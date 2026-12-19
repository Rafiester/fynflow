import { randomBytes, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import {
  DEFAULT_WEBPUSHR_AUDIENCE,
  DEFAULT_WEBPUSHR_DELIVERY_TIME,
  DEFAULT_WEBPUSHR_TIMEZONE,
  type WebpushrCredentials,
} from "@/features/webpushr/model";
import { dataDirectory } from "@/services/local/data-directory";
import {
  decryptWebpushrCredentials,
  encryptWebpushrCredentials,
  extractWebpushrEnvelopeVersion,
  webpushrCredentialScope,
} from "./credentials";
import { WebpushrError } from "./errors";

const preferencesFields = {
  timezone: z.string().min(1).max(100).default(DEFAULT_WEBPUSHR_TIMEZONE),
  defaultDeliveryTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).default(DEFAULT_WEBPUSHR_DELIVERY_TIME),
  defaultAudience: z.literal(DEFAULT_WEBPUSHR_AUDIENCE).default(DEFAULT_WEBPUSHR_AUDIENCE),
  updatedAt: z.string().datetime(),
};

const recordSchema = z.discriminatedUnion("state", [
  z.object({
    state: z.literal("disconnected"),
    ...preferencesFields,
  }),
  z.object({
    state: z.literal("connected"),
    websiteName: z.string().min(1).max(120),
    websiteUrl: z.string().min(1).max(2048),
    scope: z.string().regex(/^[a-f0-9]{64}$/),
    keyVersion: z.number().int().min(1).max(999).default(1),
    ciphertext: z.string().max(8192),
    verifiedAt: z.string().datetime(),
    ...preferencesFields,
  }),
]);

export type LocalWebpushrRecord = z.infer<typeof recordSchema>;

function isPosixPermissionSafe(stat: { mode: number; uid: number }): boolean {
  // NTFS on Windows does not enforce POSIX 0o077 mode bits reliably.
  if (process.platform === "win32") return true;
  return (
    (stat.mode & 0o077) === 0 &&
    (process.getuid === undefined || stat.uid === process.getuid())
  );
}

async function checkDirectory(path: string, create = false) {
  if (create) await mkdir(path, { recursive: true, mode: 0o700 });
  const info = await lstat(path);
  if (!info.isDirectory() || info.isSymbolicLink() || !isPosixPermissionSafe(info)) {
    throw new Error();
  }
}

async function privateRead(path: string): Promise<Buffer> {
  const openFlags =
    process.platform === "win32"
      ? constants.O_RDONLY
      : constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;
  const infoBefore = await lstat(path);
  if (!infoBefore.isFile() || infoBefore.isSymbolicLink() || !isPosixPermissionSafe(infoBefore) || infoBefore.size > 16_384) {
    throw new Error();
  }
  const handle = await open(path, openFlags);
  try {
    const info = await handle.stat();
    if (!info.isFile() || !isPosixPermissionSafe(info) || info.size > 16_384) {
      throw new Error();
    }
    return await handle.readFile();
  } finally {
    await handle.close();
  }
}

const isMissing = (error: unknown) =>
  (error as NodeJS.ErrnoException).code === "ENOENT";

const unavailable = () =>
  new WebpushrError(
    "The local Webpushr credential store could not be opened securely. Check its permissions or restore the encryption key.",
    503,
    "storage_error",
  );

export function createLocalWebpushrStore(root = dataDirectory()) {
  const privateDirectory = join(root, "webpushr-credentials");
  const keyDirectory = join(root, "webpushr-keys");
  const file = join(privateDirectory, "connection.json");
  const keyFile = join(keyDirectory, "v1.key");

  async function readRecord(): Promise<LocalWebpushrRecord | null> {
    try {
      await checkDirectory(privateDirectory);
      const raw = (await privateRead(file)).toString("utf8");
      return recordSchema.parse(JSON.parse(raw));
    } catch (error) {
      if (isMissing(error)) return null;
      throw unavailable();
    }
  }

  async function readKey(create = false): Promise<Buffer> {
    try {
      await checkDirectory(keyDirectory);
      const bytes = await privateRead(keyFile);
      if (bytes.length !== 32) throw new Error();
      return bytes;
    } catch (error) {
      if (!create || !isMissing(error)) throw unavailable();
      await checkDirectory(keyDirectory, true);
      try {
        const bytes = randomBytes(32);
        await writeFile(keyFile, bytes, { flag: "wx", mode: 0o600 });
        return bytes;
      } catch (failure) {
        if ((failure as NodeJS.ErrnoException).code === "EEXIST") return readKey(false);
        throw unavailable();
      }
    }
  }

  async function writeRecord(value: LocalWebpushrRecord) {
    const temporary = join(privateDirectory, `${randomUUID()}.tmp`);
    try {
      await checkDirectory(privateDirectory, true);
      await writeFile(temporary, JSON.stringify(value), {
        mode: 0o600,
        flag: "wx",
      });
      await rename(temporary, file);
    } catch {
      await rm(temporary, { force: true }).catch(() => undefined);
      throw unavailable();
    }
  }

  return {
    readRecord,
    async loadCredentials(): Promise<{
      credentials: WebpushrCredentials;
      record: Extract<LocalWebpushrRecord, { state: "connected" }>;
    } | null> {
      const saved = await readRecord();
      if (!saved || saved.state !== "connected") return null;
      try {
        const encryptionKey = await readKey(false);
        const envelopeVersion = extractWebpushrEnvelopeVersion(saved.ciphertext);
        if (!envelopeVersion || Number(envelopeVersion) !== saved.keyVersion) {
          throw new Error();
        }
        const credentials = decryptWebpushrCredentials(
          saved.ciphertext,
          encryptionKey,
          saved.scope,
          envelopeVersion,
        );
        if (webpushrCredentialScope(credentials) !== saved.scope) throw new Error();
        return { credentials, record: saved };
      } catch {
        throw unavailable();
      }
    },
    async saveConnection(input: {
      websiteName: string;
      websiteUrl: string;
      credentials: WebpushrCredentials;
      verifiedAt: string;
      timezone: string;
      defaultDeliveryTime: string;
      defaultAudience: typeof DEFAULT_WEBPUSHR_AUDIENCE;
    }) {
      const previous = await readRecord();
      const encryptionKey = await readKey(previous?.state !== "connected");
      const scope = webpushrCredentialScope(input.credentials);
      const updatedAt = new Date().toISOString();
      const next: LocalWebpushrRecord = {
        state: "connected",
        websiteName: input.websiteName,
        websiteUrl: input.websiteUrl,
        scope,
        keyVersion: 1,
        ciphertext: encryptWebpushrCredentials(input.credentials, encryptionKey, scope, "1"),
        verifiedAt: input.verifiedAt,
        timezone: input.timezone,
        defaultDeliveryTime: input.defaultDeliveryTime,
        defaultAudience: input.defaultAudience,
        updatedAt,
      };
      await writeRecord(next);
      return next;
    },
    async updatePreferences(input: {
      websiteName?: string;
      websiteUrl?: string;
      timezone: string;
      defaultDeliveryTime: string;
      defaultAudience: typeof DEFAULT_WEBPUSHR_AUDIENCE;
    }) {
      const previous = await readRecord();
      const updatedAt = new Date().toISOString();
      if (previous?.state === "connected") {
        const next: LocalWebpushrRecord = {
          ...previous,
          websiteName: input.websiteName ?? previous.websiteName,
          websiteUrl: input.websiteUrl ?? previous.websiteUrl,
          timezone: input.timezone,
          defaultDeliveryTime: input.defaultDeliveryTime,
          defaultAudience: input.defaultAudience,
          updatedAt,
        };
        await writeRecord(next);
        return next;
      }
      const next: LocalWebpushrRecord = {
        state: "disconnected",
        timezone: input.timezone,
        defaultDeliveryTime: input.defaultDeliveryTime,
        defaultAudience: input.defaultAudience,
        updatedAt,
      };
      await writeRecord(next);
      return next;
    },
    async disconnect() {
      const previous = await readRecord();
      const updatedAt = new Date().toISOString();
      const next: LocalWebpushrRecord = {
        state: "disconnected",
        timezone: previous?.timezone ?? DEFAULT_WEBPUSHR_TIMEZONE,
        defaultDeliveryTime: previous?.defaultDeliveryTime ?? DEFAULT_WEBPUSHR_DELIVERY_TIME,
        defaultAudience: DEFAULT_WEBPUSHR_AUDIENCE,
        updatedAt,
      };
      await writeRecord(next);
      return next;
    },
  };
}
