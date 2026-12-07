import sharp from "sharp";
import { dayLabel, timeLabel, wrapText } from "../events/share-image.render";

/** One upcoming event on the "Мої плани" card. */
export interface PlanItem {
  title: string;
  startsAt: Date;
  /** City name, or "Онлайн". */
  place: string | null;
}

const WIDTH = 1080;
const HEIGHT = 1920;
/** Instagram covers the top ~250 px (profile row) and the bottom ~340 px (reply field / link sticker) of a story. */
const SAFE_TOP = 250;
const SAFE_BOTTOM = 340;
const MARGIN = 64;
const FONT = "Montserrat, DejaVu Sans, Arial, sans-serif";
const FROM = "#8b5cf6";
const TO = "#ec4899";

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/**
 * "Мої плани" — a ready-made Instagram story (1080x1920) with the next few events the person is going to or saved, and
 * their own invitation link at the bottom ("Йди зі мною"), so a friend who opens it lands in Kiro credited to them.
 */
export async function renderPlansImage(items: PlanItem[], link: string, now = new Date()): Promise<Buffer> {
  // Three cards fit between the title and the link; the rest is a "і ще N" line.
  const shown = items.slice(0, 3);
  const more = items.length - shown.length;
  const cardH = 236;
  const gap = 28;
  let y = SAFE_TOP + 40;
  let body =
    `<defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${FROM}"/><stop offset="1" stop-color="${TO}"/></linearGradient></defs>` +
    `<rect width="${WIDTH}" height="${HEIGHT}" fill="url(#bg)"/>` +
    `<text x="${MARGIN}" y="${y + 90}" font-family="${FONT}" font-weight="bold" font-size="104" fill="#fff">Мої плани</text>` +
    `<text x="${MARGIN}" y="${y + 160}" font-family="${FONT}" font-size="42" fill="rgba(255,255,255,0.9)">куди я йду найближчим часом</text>`;
  y += 230;

  for (const item of shown) {
    const day = dayLabel(item.startsAt, now);
    const time = timeLabel(item.startsAt);
    const lines = wrapText(item.title, 24, 2);
    body +=
      `<rect x="${MARGIN}" y="${y}" rx="36" ry="36" width="${WIDTH - MARGIN * 2}" height="${cardH}" fill="#fff"/>` +
      `<rect x="${MARGIN + 24}" y="${y + 24}" rx="26" ry="26" width="200" height="${cardH - 48}" fill="${FROM}" fill-opacity="0.12"/>` +
      `<text x="${MARGIN + 124}" y="${y + 104}" text-anchor="middle" font-family="${FONT}" font-weight="bold" font-size="${day.length > 9 ? 30 : 38}" fill="#6d28d9">${esc(day)}</text>` +
      `<text x="${MARGIN + 124}" y="${y + 160}" text-anchor="middle" font-family="${FONT}" font-weight="bold" font-size="48" fill="#6d28d9">${esc(time)}</text>` +
      lines.map((line, i) => `<text x="${MARGIN + 260}" y="${y + 84 + i * 54}" font-family="${FONT}" font-weight="bold" font-size="44" fill="#111827">${esc(line)}</text>`).join("") +
      (item.place ? `<text x="${MARGIN + 260}" y="${y + 84 + lines.length * 54 + 6}" font-family="${FONT}" font-size="34" fill="#6b7280">${esc(item.place)}</text>` : "");
    y += cardH + gap;
  }
  if (more > 0) {
    body += `<text x="${WIDTH / 2}" y="${y + 30}" text-anchor="middle" font-family="${FONT}" font-weight="bold" font-size="38" fill="#fff">і ще ${more} ${more === 1 ? "подія" : more < 5 ? "події" : "подій"}…</text>`;
  }

  const bottom = HEIGHT - SAFE_BOTTOM;
  body +=
    `<rect x="${MARGIN}" y="${bottom - 190}" rx="46" ry="46" width="${WIDTH - MARGIN * 2}" height="92" fill="#fff"/>` +
    `<text x="${WIDTH / 2}" y="${bottom - 130}" text-anchor="middle" font-family="${FONT}" font-weight="bold" font-size="40" fill="#6d28d9">Йди зі мною — я в Кіро →</text>` +
    `<text x="${WIDTH / 2}" y="${bottom - 40}" text-anchor="middle" font-family="${FONT}" font-size="34" fill="rgba(255,255,255,0.92)">${esc(link.replace(/^https?:\/\//, ""))}</text>`;

  const svg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}">${body}</svg>`);
  return sharp(svg).jpeg({ quality: 90 }).toBuffer();
}
