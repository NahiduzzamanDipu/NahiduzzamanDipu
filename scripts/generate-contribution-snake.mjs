import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

const username = "NahiduzzamanDipu";
const token = process.env.GITHUB_TOKEN;
const outputDirectory = resolve(process.env.OUTPUT_DIR ?? "dist");

if (!token) {
  throw new Error("The workflow GITHUB_TOKEN is required to read GitHub's public contribution calendar.");
}

const today = new Date();
const to = new Date(
  Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate(), 23, 59, 59),
);
const from = new Date(Date.UTC(today.getUTCFullYear() - 1, today.getUTCMonth(), today.getUTCDate()));
from.setUTCDate(from.getUTCDate() - from.getUTCDay());

const query = `
  query ContributionCalendar($login: String!, $from: DateTime!, $to: DateTime!) {
    user(login: $login) {
      login
      contributionsCollection(from: $from, to: $to) {
        contributionCalendar {
          totalContributions
          weeks {
            contributionDays {
              contributionCount
              contributionLevel
              date
              weekday
            }
          }
        }
      }
    }
  }
`;

const response = await fetch("https://api.github.com/graphql", {
  method: "POST",
  headers: {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
    "X-GitHub-Api-Version": "2022-11-28",
  },
  body: JSON.stringify({
    query,
    variables: { login: username, from: from.toISOString(), to: to.toISOString() },
  }),
});

if (!response.ok) {
  throw new Error(`GitHub GraphQL request failed with HTTP ${response.status}.`);
}

const payload = await response.json();
if (payload.errors?.length) {
  throw new Error(`GitHub GraphQL error: ${payload.errors.map((item) => item.message).join("; ")}`);
}

const profile = payload.data?.user;
if (profile?.login?.toLowerCase() !== username.toLowerCase()) {
  throw new Error(`GitHub returned no public contribution calendar for ${username}.`);
}

const calendar = profile.contributionsCollection.contributionCalendar;
if (!calendar.weeks?.length) throw new Error("GitHub returned an empty contribution calendar.");

const total = calendar.totalContributions;
const weekCount = calendar.weeks.length;
const dayCount = weekCount * 7;
const pitch = 14;
const cell = 10;
const left = 56;
const top = 112;
const right = 24;
const bottom = 46;
const gridWidth = weekCount * pitch;
const width = left + gridWidth + right;
const height = top + 7 * pitch + bottom;
const contributionLevels = {
  NONE: 0,
  FIRST_QUARTILE: 1,
  SECOND_QUARTILE: 2,
  THIRD_QUARTILE: 3,
  FOURTH_QUARTILE: 4,
};
const calendarDays = calendar.weeks.flatMap((week) => week.contributionDays);
const contributionsByDate = new Map(calendarDays.map((day) => [day.date, Number(day.contributionCount)]));
const fromDate = from.toISOString().slice(0, 10);
const endDate = to.toISOString().slice(0, 10);
const gridTotal = calendarDays
  .filter((day) => day.date >= fromDate && day.date <= endDate)
  .reduce((sum, day) => sum + Number(day.contributionCount), 0);
if (gridTotal !== calendar.totalContributions) {
  throw new Error(
    `GitHub total (${calendar.totalContributions}) does not match the calendar cells (${gridTotal}); refusing to publish a misleading graphic.`,
  );
}

let longestStreak = 0;
let runningStreak = 0;
for (const day of [...calendarDays].sort((a, b) => a.date.localeCompare(b.date))) {
  if (day.date < fromDate || day.date > endDate) continue;
  if (day.contributionCount > 0) {
    runningStreak += 1;
    longestStreak = Math.max(longestStreak, runningStreak);
  } else {
    runningStreak = 0;
  }
}

let currentStreak = 0;
const yesterday = new Date(to);
yesterday.setUTCDate(yesterday.getUTCDate() - 1);
let streakDate = endDate;
if ((contributionsByDate.get(streakDate) ?? 0) === 0) streakDate = yesterday.toISOString().slice(0, 10);
if ((contributionsByDate.get(streakDate) ?? 0) > 0) {
  for (let date = new Date(`${streakDate}T00:00:00Z`); date >= from; date.setUTCDate(date.getUTCDate() - 1)) {
    if ((contributionsByDate.get(date.toISOString().slice(0, 10)) ?? 0) === 0) break;
    currentStreak += 1;
  }
}

function escapeXml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function cellColor(level, theme) {
  if (theme === "dark") {
    return ["#161b22", "#0e4429", "#006d32", "#26a641", "#39d353"][level];
  }
  return ["#ebedf0", "#9be9a8", "#40c463", "#30a14e", "#216e39"][level];
}

function buildSnakePath() {
  const points = [];
  for (let week = 0; week < weekCount; week += 1) {
    const rows = week % 2 === 0 ? [0, 1, 2, 3, 4, 5, 6] : [6, 5, 4, 3, 2, 1, 0];
    for (const day of rows) {
      points.push(`${left + week * pitch + cell / 2},${top + day * pitch + cell / 2}`);
    }
  }
  return `M${points[0]}L${points.slice(1).join("L")}`;
}

function buildGrowthFrames() {
  const foods = [];
  let stepIndex = 0;
  for (let week = 0; week < weekCount; week += 1) {
    const daysByRow = new Map(
      calendar.weeks[week].contributionDays.map((day) => [Number(day.weekday), day]),
    );
    const rows = week % 2 === 0 ? [0, 1, 2, 3, 4, 5, 6] : [6, 5, 4, 3, 2, 1, 0];
    for (const row of rows) {
      const day = daysByRow.get(row);
      if (
        day?.date >= fromDate &&
        day.date <= endDate &&
        Number(day.contributionCount) > 0
      ) {
        foods.push({ stepIndex, count: Number(day.contributionCount) });
      }
      stepIndex += 1;
    }
  }

  const frames = [{ time: 0, length: initialUnits }];
  let length = initialUnits;
  for (const food of foods) {
    length = Math.min(snakeUnits, length + food.count);
    const time = (food.stepIndex + 1) / dayCount;
    if (time < 1) frames.push({ time, length });
  }
  frames.push({ time: 1, length: snakeUnits });

  return {
    keyTimes: frames.map((frame) => frame.time.toFixed(5)).join(";"),
    values: frames.map((frame) => `${frame.length} ${dayCount}`).join(";"),
  };
}

function monthLabels() {
  const labels = [];
  let previousMonth = "";
  for (let week = 0; week < weekCount; week += 1) {
    const firstDay = calendar.weeks[week].contributionDays[0];
    if (!firstDay) continue;
    const date = new Date(`${firstDay.date}T00:00:00Z`);
    const monthKey = `${date.getUTCFullYear()}-${date.getUTCMonth()}`;
    if (monthKey !== previousMonth) {
      labels.push(
        `<text x="${left + week * pitch}" y="${top - 18}" class="muted" font-size="12">${date.toLocaleString("en", { month: "short", timeZone: "UTC" })}</text>`,
      );
      previousMonth = monthKey;
    }
  }
  return labels.join("");
}

const path = buildSnakePath();
const snakeUnits = Math.min(total, dayCount - 2);
const initialUnits = 0;
const growthFrames = buildGrowthFrames();
const duration = 18;
const startLabel = from.toISOString().slice(0, 10);
const endLabel = to.toISOString().slice(0, 10);
const readableTotal = new Intl.NumberFormat("en-US").format(total);
const readableCurrentStreak = new Intl.NumberFormat("en-US").format(currentStreak);
const readableLongestStreak = new Intl.NumberFormat("en-US").format(longestStreak);

function createSvg(theme) {
  const dark = theme === "dark";
  const colors = dark
    ? {
        background: "#0d1117",
        text: "#f0f6fc",
        muted: "#8b949e",
        body: "#26a641",
        head: "#7ee787",
      }
    : {
        background: "#ffffff",
        text: "#24292f",
        muted: "#57606a",
        body: "#2da44e",
        head: "#40c463",
      };

  const cells = calendar.weeks
    .map((week, weekIndex) => {
      const daysByRow = new Map(week.contributionDays.map((day) => [Number(day.weekday), day]));
      return Array.from({ length: 7 }, (_, row) => {
        const day = daysByRow.get(row);
        const withinRange = day && day.date >= fromDate && day.date <= endDate;
        const contributionCount = withinRange ? Number(day.contributionCount) : 0;
        const level = withinRange ? contributionLevels[day.contributionLevel] ?? 0 : 0;
        const x = left + weekIndex * pitch;
        const y = top + row * pitch;
        const title = day
          ? `<title>${escapeXml(`${contributionCount} contribution${contributionCount === 1 ? "" : "s"} on ${day.date}`)}</title>`
          : "";
        return `<rect x="${x}" y="${y}" width="${cell}" height="${cell}" rx="2" fill="${cellColor(level, theme)}">${title}</rect>`;
      }).join("");
    })
    .join("");

  const weekdayLabels = [
    `<text x="0" y="${top + pitch * 2 + 3}" class="muted" font-size="11">Mon</text>`,
    `<text x="0" y="${top + pitch * 4 + 3}" class="muted" font-size="11">Wed</text>`,
    `<text x="0" y="${top + pitch * 6 + 3}" class="muted" font-size="11">Fri</text>`,
  ].join("");

  const metricCenters = [left + gridWidth / 6, left + gridWidth / 2, left + (gridWidth * 5) / 6];
  const metrics = [
    [readableTotal, "Contributions"],
    [readableCurrentStreak, "Current streak"],
    [readableLongestStreak, "Longest streak"],
  ].map(([value, label], index) =>
    `<text x="${metricCenters[index]}" y="60" class="metric" text-anchor="middle">${value}</text><text x="${metricCenters[index]}" y="80" class="muted" text-anchor="middle">${label}</text>`,
  ).join("");
  const dividers = [1, 2].map((index) =>
    `<line x1="${left + (gridWidth * index) / 3}" y1="45" x2="${left + (gridWidth * index) / 3}" y2="84" stroke="${colors.muted}" stroke-opacity="0.35"/>`,
  ).join("");

  const legend = [0, 1, 2, 3, 4]
    .map((level, index) => {
      const x = left + gridWidth - 92 + index * 16;
      return `<rect x="${x}" y="${height - 15}" width="11" height="11" rx="2" fill="${cellColor(level, theme)}"/>`;
    })
    .join("");

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-labelledby="title description">
  <title id="title">Contribution Snake — ${readableTotal} GitHub contributions</title>
  <desc id="description">A GitHub-style contribution calendar from ${startLabel} to ${endLabel}, colored from light to dark green by GitHub contribution level. An animated green snake grows to represent ${readableTotal} contributions. The exact score comes from GitHub's contribution calendar.</desc>
  <rect width="100%" height="100%" rx="12" fill="${colors.background}"/>
  <style>
    .title { fill: ${colors.text}; font: 600 16px -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; }
    .metric { fill: ${colors.text}; font: 600 17px -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; }
    .muted { fill: ${colors.muted}; font: 12px -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; }
    @media (prefers-reduced-motion: reduce) { .snake-motion { display: none; } }
  </style>
  <text x="${left}" y="28" class="title">Contribution Snake</text>
  <text x="${left + gridWidth}" y="28" class="muted" text-anchor="end">${startLabel} — ${endLabel}</text>
  ${metrics}
  ${dividers}
  ${monthLabels()}
  ${weekdayLabels}
  ${cells}
  <path d="${path}" pathLength="${dayCount}" fill="none" stroke="${colors.body}" stroke-width="${cell * 0.72}" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="${initialUnits} ${dayCount}" opacity="0.96" class="snake-motion">
    <animate attributeName="stroke-dasharray" values="${growthFrames.values}" keyTimes="${growthFrames.keyTimes}" dur="${duration}s" repeatCount="indefinite"/>
    <animate attributeName="stroke-dashoffset" values="0;-${dayCount};-${dayCount * 2}" dur="${duration}s" repeatCount="indefinite"/>
  </path>
  <circle r="${cell * 0.52}" fill="${colors.head}" class="snake-motion">
    <animateMotion path="${path}" dur="${duration}s" repeatCount="indefinite" calcMode="linear"/>
  </circle>
  <text x="${left}" y="${height - 7}" class="muted" font-size="11">GitHub activity · snake length scales with contributions</text>
  <text x="${left + gridWidth - 98}" y="${height - 6}" class="muted" text-anchor="end" font-size="11">Less</text>
  ${legend}
  <text x="${left + gridWidth - 2}" y="${height - 6}" class="muted" font-size="11">More</text>
</svg>`;
}

await mkdir(outputDirectory, { recursive: true });
await Promise.all([
  writeFile(resolve(outputDirectory, "contribution-snake-light.svg"), createSvg("light"), "utf8"),
  writeFile(resolve(outputDirectory, "contribution-snake-dark.svg"), createSvg("dark"), "utf8"),
]);

console.log(
  `Generated contribution calendars for ${username}: ${readableTotal} contributions from ${startLabel} to ${endLabel}.`,
);
