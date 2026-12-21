import {
  CLICK_SHARE_LABEL,
  formatCount,
  getRankingVisual,
  NO_RANKINGS,
  rankingTotalFontSize,
  ZERO_CLICKS,
  type RankingVisual,
} from "./ranking-visual-data";
import {
  buildDisclosureLines,
  formatPeriodLabel,
  getExportVisualFilename,
  type ExportVisualKind,
  type ReportExportSnapshot,
} from "./report-export";

const WIDTH = 536;
const PADDING = 24;
const GAP = 16;
const SCALE = 3;
const DONUT_SIZE = 272;
const LEGEND_TOP = PADDING + 58 + DONUT_SIZE + 36;
const BODY = "#18181B";
const SECONDARY = "#65656F";
const BORDER = "#E4E4E7";
const MUTED = "#F4F4F5";
const DEMO_BG = "#DBEAFE";
const DEMO_TEXT = "#1E40AF";

function drawText(
  ctx: CanvasRenderingContext2D,
  value: string,
  x: number,
  y: number,
  font: string,
  color = BODY,
  align: CanvasTextAlign = "left",
) {
  ctx.font = font;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = "middle";
  ctx.fillText(value, x, y);
}

function wrapName(ctx: CanvasRenderingContext2D, name: string, width: number) {
  const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
  return name.split(/\r\n|[\n\r]/).flatMap((paragraph) => {
    const lines: string[] = [];
    let line = "";
    for (const word of paragraph.replaceAll("\t", "    ").split(/( +)/)) {
      if (ctx.measureText(line + word).width <= width) {
        line += word;
        continue;
      }
      if (line.trimEnd()) lines.push(line.trimEnd());
      line = "";
      if (!word.trim()) continue;
      if (ctx.measureText(word).width <= width) {
        line = word;
        continue;
      }
      for (const { segment } of graphemes.segment(word)) {
        if (line && ctx.measureText(line + segment).width > width) {
          lines.push(line);
          line = "";
        }
        line += segment;
      }
    }
    lines.push(line.trimEnd());
    return lines;
  });
}

const FONT_FALLBACK = "ui-sans-serif, system-ui, -apple-system, sans-serif";
const FONT_LOAD_TIMEOUT_MS = 1_500;
const BLOB_TIMEOUT_MS = 10_000;

function resolveFontBuilder() {
  let raw = "";
  try {
    raw = getComputedStyle(document.documentElement)
      .getPropertyValue("--font-geist-sans")
      .trim();
  } catch {
    raw = "";
  }
  const family = raw ? `${raw}, ${FONT_FALLBACK}` : FONT_FALLBACK;
  return (size: number, weight = 400) => `${weight} ${size}px ${family}`;
}

async function ensureFonts(font: (size: number, weight?: number) => string, sample: string) {
  if (typeof document === "undefined" || !("fonts" in document)) return;
  try {
    const loadPromise = Promise.allSettled([
      document.fonts.load(font(14), sample || "Notifications"),
      document.fonts.load(font(12, 500)),
      document.fonts.load(font(18, 600)),
      document.fonts.load(font(32, 600)),
    ]).then(() => document.fonts.ready);

    await Promise.race([
      loadPromise,
      new Promise<void>((resolve) => {
        window.setTimeout(resolve, FONT_LOAD_TIMEOUT_MS);
      }),
    ]);
  } catch {
    // Font API failures must never block PNG generation; canvas falls back to system sans-serif.
  }
}

function formatExportItemCaption(
  clicked: number,
  hasClicks: boolean,
  shareLabel: string,
): string {
  if (!hasClicks || clicked <= 0) return "Clicks";
  return `Clicks · ${shareLabel}`;
}
function drawDemoBadge(
  ctx: CanvasRenderingContext2D,
  xRight: number,
  centerY: number,
  font: (size: number, weight?: number) => string,
) {
  const label = "DEMO DATA";
  ctx.font = font(12, 700);
  const w = ctx.measureText(label).width + 24;
  const h = 28;
  ctx.beginPath();
  ctx.roundRect(xRight - w, centerY - h / 2, w, h, 6);
  ctx.fillStyle = DEMO_BG;
  ctx.fill();
  drawText(ctx, label, xRight - w / 2, centerY, font(12, 700), DEMO_TEXT, "center");
}

function drawDonut(
  ctx: CanvasRenderingContext2D,
  ranking: RankingVisual,
  cx: number,
  cy: number,
  size: number,
  font: (size: number, weight?: number) => string,
) {
  const inner = size * 0.31;
  const outer = size * 0.485;
  const mid = (inner + outer) / 2;
  const circle = Math.PI * 2;
  const segments = ranking.items.filter(({ clicked }) => clicked > 0);
  let angle = -Math.PI / 2;
  if (segments.length === 0) {
    ctx.beginPath();
    ctx.arc(cx, cy, mid, 0, circle);
    ctx.lineWidth = outer - inner;
    ctx.strokeStyle = MUTED;
    ctx.stroke();
  }
  for (const segment of segments) {
    const end = angle + circle * segment.share;
    ctx.beginPath();
    ctx.arc(cx, cy, outer, angle, end);
    ctx.arc(cx, cy, inner, end, angle, true);
    ctx.closePath();
    ctx.fillStyle = segment.fill;
    ctx.fill();
    if (segments.length > 1) {
      ctx.lineJoin = "round";
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = "#FFFFFF";
      ctx.stroke();
    }
    angle = end;
  }

  angle = -Math.PI / 2;
  for (const segment of segments) {
    const sweep = circle * segment.share;
    const middle = angle + sweep / 2;
    if (segment.labelOnSegment) {
      drawText(
        ctx,
        segment.shareLabel,
        cx + Math.cos(middle) * mid,
        cy + Math.sin(middle) * mid,
        font(size < 250 ? 11 : 12, 600),
        segment.ink,
        "center",
      );
    }
    angle += sweep;
  }
  const totalSize =
    size < 250
      ? Math.max(12, Math.round(rankingTotalFontSize(ranking.totalLabel) * 0.85))
      : rankingTotalFontSize(ranking.totalLabel);
  drawText(ctx, ranking.totalLabel, cx, cy - 8, font(totalSize, 600), BODY, "center");
  drawText(ctx, "Total Clicks", cx, cy + 16, font(11, 500), SECONDARY, "center");
}

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.rel = "noopener";
  link.style.display = "none";
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export async function canvasToPngBlob(
  canvas: HTMLCanvasElement,
  timeoutMs = BLOB_TIMEOUT_MS,
): Promise<Blob> {
  if (!canvas.width || !canvas.height) {
    throw new Error("PNG export produced an empty canvas.");
  }
  const blob = await new Promise<Blob | null>((resolve, reject) => {
    let settled = false;
    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error("PNG generation timed out. Please try again."));
    }, timeoutMs);

    try {
      canvas.toBlob((result) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        resolve(result);
      }, "image/png");
    } catch (err) {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      reject(err instanceof Error ? err : new Error("Could not encode PNG image."));
    }
  });
  if (!blob || blob.size === 0) {
    throw new Error("Could not create the PNG image (empty output).");
  }
  return blob;
}

export async function downloadRankingVisuals(
  rankings: RankingVisual[],
  period: string,
  opts?: { filename?: string; isDemo?: boolean },
) {
  const font = resolveFontBuilder();
  const names = rankings.flatMap(({ items }) => items.map(({ name }) => name)).join(" ");
  await ensureFonts(font, names);

  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Image export is unavailable in this browser.");
  const periodLabel = formatPeriodLabel(period);

  const layouts = rankings.map((ranking) => {
    const hasClicks = ranking.total > 0;
    const entries = ranking.items.map((item) => ({
      item,
      count: formatCount.format(item.clicked),
      caption: formatExportItemCaption(item.clicked, hasClicks, item.shareLabel),
    }));
    let countWidth = 56;
    for (const { count, caption } of entries) {
      ctx.font = font(14, 600);
      countWidth = Math.max(countWidth, ctx.measureText(count).width);
      ctx.font = font(10);
      countWidth = Math.max(countWidth, ctx.measureText(caption).width);
    }
    const nameX = PADDING + 32;
    const nameWidth = WIDTH - nameX - PADDING - countWidth - 16;
    ctx.font = font(14);
    const rows = entries.map((entry) => {
      const lines = wrapName(ctx, entry.item.name, nameWidth);
      return {
        ...entry,
        lines,
        height: Math.max(38, lines.length * 20 + 12) + 20,
      };
    });
    return {
      ranking,
      rows,
      nameX,
      nameWidth,
      height:
        LEGEND_TOP + rows.reduce((sum, row) => sum + row.height, 0) + PADDING,
    };
  });

  const cardHeight = Math.max(...layouts.map(({ height }) => height));
  const width =
    2 * PADDING + layouts.length * WIDTH + (layouts.length - 1) * GAP;
  const height = 56 + cardHeight + PADDING;
  const scale = Math.min(
    SCALE,
    8192 / Math.max(width, height),
    Math.sqrt(16_000_000 / (width * height)),
  );
  canvas.width = Math.ceil(width * scale);
  canvas.height = Math.ceil(height * scale);
  ctx.scale(scale, scale);
  ctx.fillStyle = "#FFFFFF";
  ctx.fillRect(0, 0, canvas.width / scale, canvas.height / scale);

  drawText(ctx, `Push Notification Performance · ${periodLabel}`, PADDING, 30, font(16, 600));
  if (opts?.isDemo) {
    drawDemoBadge(ctx, width - PADDING, 30, font);
  }

  layouts.forEach(({ ranking, rows, nameX, nameWidth }, index) => {
    ctx.save();
    ctx.translate(PADDING + index * (WIDTH + GAP), 56);
    ctx.beginPath();
    ctx.roundRect(0.5, 0.5, WIDTH - 1, cardHeight - 1, 10);
    ctx.lineWidth = 1;
    ctx.strokeStyle = BORDER;
    ctx.stroke();

    drawText(ctx, ranking.title, PADDING, PADDING + 8, font(18, 600));
    drawText(ctx, ranking.description, PADDING, PADDING + 29, font(12), SECONDARY);
    const chartCenterY = PADDING + 58 + DONUT_SIZE / 2;
    drawDonut(ctx, ranking, WIDTH / 2, chartCenterY, DONUT_SIZE, font);
    const caption =
      ranking.total > 0
        ? CLICK_SHARE_LABEL
        : ranking.items.length
          ? ZERO_CLICKS
          : NO_RANKINGS;
    drawText(
      ctx,
      caption,
      WIDTH / 2,
      chartCenterY + DONUT_SIZE / 2 + 12,
      font(11),
      SECONDARY,
      "center",
    );

    let y = LEGEND_TOP;
    for (const { item, lines, height: rowHeight, count, caption: itemCap } of rows) {
      ctx.fillStyle = BORDER;
      ctx.fillRect(PADDING, y, WIDTH - 2 * PADDING, 1);
      ctx.beginPath();
      ctx.roundRect(PADDING, y + 10, 22, 22, 3);
      ctx.fillStyle = item.fill;
      ctx.fill();
      drawText(ctx, String(item.rank), PADDING + 11, y + 21, font(11, 600), item.ink, "center");
      lines.forEach((line, lineIndex) =>
        drawText(ctx, line, nameX, y + 20 + lineIndex * 20, font(14)),
      );
      const barTop = y + 14 + lines.length * 20;
      ctx.beginPath();
      ctx.roundRect(nameX, barTop, nameWidth, 4, 2);
      ctx.fillStyle = MUTED;
      ctx.fill();
      if (item.comparison > 0) {
        ctx.beginPath();
        ctx.roundRect(nameX, barTop, nameWidth * item.comparison, 4, 2);
        ctx.fillStyle = item.fill;
        ctx.fill();
      }
      drawText(ctx, count, WIDTH - PADDING, y + 20, font(14, 600), BODY, "right");
      drawText(ctx, itemCap, WIDTH - PADDING, y + 38, font(10), SECONDARY, "right");
      y += rowHeight;
    }
    ctx.restore();
  });

  const blob = await canvasToPngBlob(canvas);
  const fallbackName = getExportVisualFilename(
    period,
    rankings.length > 1
      ? "highlights"
      : rankings[0]?.kind === "bottom"
        ? "bottom-3"
        : "top-3",
  );
  triggerDownload(blob, opts?.filename ?? fallbackName);
}

function drawKpiRow(
  ctx: CanvasRenderingContext2D,
  snapshot: ReportExportSnapshot,
  x: number,
  y: number,
  totalWidth: number,
  cardHeight: number,
  font: (size: number, weight?: number) => string,
) {
  const cards = [
    { label: "Total Notifications", value: formatCount.format(snapshot.notifications) },
    { label: "Total Delivered", value: snapshot.deliveredLabel },
    { label: "Total Clicked", value: snapshot.clickedLabel },
    { label: "Delivery CTR", value: snapshot.deliveryCtrLabel },
    { label: "Workbook CTR", value: snapshot.workbookCtrLabel },
  ];
  const gap = 20;
  const cardW = (totalWidth - gap * (cards.length - 1)) / cards.length;
  cards.forEach((card, i) => {
    const cx = x + i * (cardW + gap);
    ctx.beginPath();
    ctx.roundRect(cx, y, cardW, cardHeight, 12);
    ctx.fillStyle = "#FAFAFA";
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = BORDER;
    ctx.stroke();

    drawText(ctx, card.label, cx + 26, y + 48, font(16, 500), SECONDARY);
    drawText(ctx, card.value, cx + 26, y + 98, font(40, 700), BODY);
  });
}

async function renderMonthlyOverviewCanvas(
  snapshot: ReportExportSnapshot,
): Promise<HTMLCanvasElement> {
  const font = resolveFontBuilder();
  await ensureFonts(font, snapshot.websiteContext ?? "Push Notification Performance");

  const W = 1600;
  const H = 640;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Image export is unavailable in this browser.");

  ctx.fillStyle = "#FFFFFF";
  ctx.fillRect(0, 0, W, H);

  const pad = 72;
  drawText(ctx, "Push Notification Performance", pad, 92, font(40, 700), BODY);
  const subtitle = [
    formatPeriodLabel(snapshot.period),
    snapshot.sourceLabel,
    snapshot.websiteContext,
  ]
    .filter(Boolean)
    .join(" · ");
  drawText(ctx, subtitle, pad, 144, font(22, 400), SECONDARY);
  if (snapshot.isDemo) {
    drawDemoBadge(ctx, W - pad, 92, font);
  }

  ctx.fillStyle = BORDER;
  ctx.fillRect(pad, 192, W - pad * 2, 1.5);

  drawKpiRow(ctx, snapshot, pad, 250, W - pad * 2, 148, font);

  const notes = buildDisclosureLines(snapshot, { includeDemoText: false });
  if (notes.length > 0) {
    let ny = 472;
    for (const note of notes.slice(0, 3)) {
      drawText(ctx, note, pad, ny, font(16, 400), SECONDARY);
      ny += 28;
    }
  } else {
    drawText(
      ctx,
      "Delivery CTR = Clicked / Delivered  ·  Workbook CTR = (Clicked + Closed) / Delivered",
      pad,
      482,
      font(16, 400),
      SECONDARY,
    );
  }

  return canvas;
}

function drawFullReportRankingCard(
  ctx: CanvasRenderingContext2D,
  ranking: RankingVisual,
  x: number,
  y: number,
  w: number,
  h: number,
  font: (size: number, weight?: number) => string,
) {
  ctx.save();
  ctx.translate(x, y);
  ctx.beginPath();
  ctx.roundRect(0, 0, w, h, 14);
  ctx.fillStyle = "#FFFFFF";
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = BORDER;
  ctx.stroke();

  drawText(ctx, ranking.title, 36, 42, font(25, 700), BODY);
  drawText(ctx, ranking.description, 36, 74, font(16, 400), SECONDARY);

  const donutSize = 278;
  const donutCx = 180;
  const donutCy = h / 2 + 24;
  drawDonut(ctx, ranking, donutCx, donutCy, donutSize, font);
  drawText(
    ctx,
    ranking.total > 0 ? CLICK_SHARE_LABEL : ranking.items.length ? ZERO_CLICKS : NO_RANKINGS,
    donutCx,
    donutCy + donutSize / 2 + 26,
    font(14, 400),
    SECONDARY,
    "center",
  );

  const listX = 356;
  const listW = w - listX - 36;
  const hasClicks = ranking.total > 0;
  const itemCount = Math.max(1, ranking.items.length);
  const availH = h - 148;
  const slotH = Math.min(138, Math.max(106, Math.floor(availH / itemCount)));
  let ry = 122 + Math.max(0, Math.floor((availH - slotH * itemCount) / 2));

  for (const item of ranking.items) {
    const countStr = formatCount.format(item.clicked);
    const capStr = formatExportItemCaption(item.clicked, hasClicks, item.shareLabel);
    ctx.font = font(20, 700);
    const countW = Math.max(82, ctx.measureText(countStr).width);
    ctx.font = font(13, 400);
    const capW = Math.max(countW, ctx.measureText(capStr).width);
    const nameX = listX + 38;
    const nameW = Math.max(140, listW - 38 - capW - 20);

    ctx.font = font(17, 500);
    const allLines = wrapName(ctx, item.name, nameW);
    const wrapped = allLines.slice(0, 2);
    if (allLines.length > 2 && wrapped[1]) {
      wrapped[1] = `${wrapped[1].slice(0, -1)}…`;
    }

    // Rank chip
    ctx.beginPath();
    ctx.roundRect(listX, ry + 2, 28, 28, 6);
    ctx.fillStyle = item.fill;
    ctx.fill();
    drawText(ctx, String(item.rank), listX + 14, ry + 16, font(14, 700), item.ink, "center");

    // Title
    wrapped.forEach((line, li) => {
      drawText(ctx, line, nameX, ry + 16 + li * 24, font(17, 500), BODY);
    });

    // Click count & percentage caption (always visible for non-zero clicks)
    drawText(ctx, countStr, listX + listW, ry + 16, font(20, 700), BODY, "right");
    drawText(ctx, capStr, listX + listW, ry + 42, font(13, 400), SECONDARY, "right");

    // Comparison bar
    const barY = ry + 22 + wrapped.length * 24;
    ctx.beginPath();
    ctx.roundRect(nameX, barY, nameW, 7, 3.5);
    ctx.fillStyle = MUTED;
    ctx.fill();
    if (item.comparison > 0) {
      ctx.beginPath();
      ctx.roundRect(nameX, barY, Math.max(5, nameW * item.comparison), 7, 3.5);
      ctx.fillStyle = item.fill;
      ctx.fill();
    }

    ry += slotH;
    if (item.rank < ranking.items.length) {
      ctx.fillStyle = BORDER;
      ctx.fillRect(listX, ry - 20, listW, 1);
    }
  }

  ctx.restore();
}

export async function renderFullMonthlyReportCanvas(
  snapshot: ReportExportSnapshot,
): Promise<HTMLCanvasElement> {
  const font = resolveFontBuilder();
  const sample = [...snapshot.top, ...snapshot.bottom]
    .map((i) => i.name)
    .join(" ");
  await ensureFonts(font, sample);

  const W = 1920;
  const H = 1080;
  const pad = 72;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Image export is unavailable in this browser.");

  ctx.fillStyle = "#FFFFFF";
  ctx.fillRect(0, 0, W, H);

  // Header
  drawText(ctx, "Push Notification Performance", pad, 86, font(42, 700), BODY);
  const subtitle = [
    formatPeriodLabel(snapshot.period),
    snapshot.sourceLabel,
    snapshot.websiteContext,
  ]
    .filter(Boolean)
    .join(" · ");
  drawText(ctx, subtitle, pad, 138, font(22, 400), SECONDARY);
  if (snapshot.isDemo) {
    drawDemoBadge(ctx, W - pad, 86, font);
  }
  ctx.fillStyle = BORDER;
  ctx.fillRect(pad, 178, W - pad * 2, 1.5);

  // KPI Strip (tight vertical label→value rhythm)
  drawKpiRow(ctx, snapshot, pad, 208, W - pad * 2, 144, font);

  // Side-by-side Top 3 & Bottom 3 Panels
  const topRanking = getRankingVisual("top", snapshot.top);
  const bottomRanking = getRankingVisual("bottom", snapshot.bottom);
  const panelGap = 32;
  const panelW = (W - pad * 2 - panelGap) / 2;
  const panelY = 388;
  const panelH = 568;
  drawFullReportRankingCard(ctx, topRanking, pad, panelY, panelW, panelH, font);
  drawFullReportRankingCard(
    ctx,
    bottomRanking,
    pad + panelW + panelGap,
    panelY,
    panelW,
    panelH,
    font,
  );

  // Footer coverage / disclosure note (no watermark, no duplicate DEMO DATA line!)
  ctx.fillStyle = BORDER;
  ctx.fillRect(pad, 986, W - pad * 2, 1);
  const notes = buildDisclosureLines(snapshot, { includeDemoText: false });
  const footerText =
    notes.length > 0
      ? notes.join("  ·  ")
      : "Delivery CTR = Clicked / Delivered  ·  Workbook CTR = (Clicked + Closed) / Delivered";
  drawText(ctx, footerText, pad, 1022, font(15, 400), SECONDARY);

  return canvas;
}

export async function createFullReportPreview(snapshot: ReportExportSnapshot): Promise<{
  url: string;
  blob: Blob;
  filename: string;
}> {
  const canvas = await renderFullMonthlyReportCanvas(snapshot);
  const blob = await canvasToPngBlob(canvas);
  return {
    url: URL.createObjectURL(blob),
    blob,
    filename: getExportVisualFilename(snapshot.period, "full-report"),
  };
}

export async function downloadReportVisual(
  kind: ExportVisualKind,
  snapshot: ReportExportSnapshot,
): Promise<string> {
  const filename = getExportVisualFilename(snapshot.period, kind);
  if (kind === "overview") {
    const canvas = await renderMonthlyOverviewCanvas(snapshot);
    const blob = await canvasToPngBlob(canvas);
    triggerDownload(blob, filename);
    return filename;
  }
  if (kind === "full-report") {
    const canvas = await renderFullMonthlyReportCanvas(snapshot);
    const blob = await canvasToPngBlob(canvas);
    triggerDownload(blob, filename);
    return filename;
  }
  const top = getRankingVisual("top", snapshot.top);
  const bottom = getRankingVisual("bottom", snapshot.bottom);
  const targets =
    kind === "top-3" ? [top] : kind === "bottom-3" ? [bottom] : [top, bottom];
  await downloadRankingVisuals(targets, snapshot.period, {
    filename,
    isDemo: snapshot.isDemo,
  });
  return filename;
}
