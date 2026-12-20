import { open, mkdir, rename, rm, readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { dataDirectory } from "./data-directory";
import { workspaceBackup } from "@/lib/persistence/workspace";
import type { ReportingDataset } from "@/types/domain";

export class WorkspaceConflict extends Error {}
export async function writePrivateJson(file: string, value: unknown) {
  const dir = path.dirname(file);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const temp = file + "." + randomUUID() + ".tmp";
  const bytes = JSON.stringify(value);
  try {
    const fd = await open(temp, "wx", 0o600);
    try {
      await fd.writeFile(bytes);
      await fd.sync();
    } finally {
      await fd.close();
    }
    if ((await readFile(temp, "utf8")) !== bytes)
      throw Error("Snapshot verification failed.");
    await rename(temp, file);
    if (process.platform !== "win32") {
      const directory = await open(dir, "r");
      try {
        await directory.sync();
      } finally {
        await directory.close();
      }
    }
  } finally {
    await rm(temp, { force: true });
  }
}

// An abandoned lock blocks writes until inspected; never steal another writer's lock.
export async function withFileLock<T>(file: string, run: () => Promise<T>) {
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const lock = file + ".lock";
  try {
    await mkdir(lock, { mode: 0o700 });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "EEXIST")
      throw new WorkspaceConflict(
        "Another write is in progress. Reload before retrying."
      );
    throw e;
  }
  try {
    return await run();
  } finally {
    await rm(lock, { recursive: true });
  }
}

export async function snapshotWorkspace(
  dataset: ReportingDataset,
  reason: string
) {
  const file = path.join(
    dataDirectory(),
    "backups",
    reason + "-" + randomUUID() + ".json"
  );
  await writePrivateJson(file, workspaceBackup(dataset));
  return file;
}
