// プロフィール画像を assets/ に生成する。依存パッケージなし。
// 使い方: GITHUB_TOKEN=... node scripts/generate.mjs
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { detect, manifests, rank } from './stack.mjs';

const ICONS = JSON.parse(await readFile(new URL('./icons.json', import.meta.url), 'utf8'));

const LOGIN = process.env.PROFILE_LOGIN || 'IKDrocket';

// ---- 手で編集する部分 ----------------------------------------
const PROMPT = '~/tokyo $ launch';
const about = (years) => [
  ['LOCATION', 'Tokyo'],
  ['MOSTLY', 'Shell, TypeScript'],
  ['TINKERING', 'dotfiles'],
  ['SINCE', `${years} years on GitHub`],
];
// 非公開リポジトリを集計に含めるか。true にするには ACCESS_TOKEN が必要。
// 公開されるのは合計の数字と技術の名前だけで、リポジトリ名や中身は画像にもログにも出さない。
export const PRIVATE = {
  stats: false, // 言語、コミット数、プルリクエスト数、活動
  stack: false, // 技術スタック
};
// --------------------------------------------------------------

const THEMES = {
  dark: { sky: ['#12173d', '#4a3a8c'], title: '#ffffff', prompt: '#ffc2a6', star: '#ffffff', trail: '#ffffff',
    planet: ['#ff7a45', '#d9531f'], body: ['#ffffff', '#c4cbee'],
    card: '#151b2b', line: '#30363d', text: '#e6edf3', sub: '#9da7b3', head: '#ff9b73', key: '#ffa657', str: '#79c0ff', cmd: '#7ee787', bar: '#ff7a45' },
  light: { sky: ['#bcd7ff', '#ffe0cf'], title: '#1a1f4b', prompt: '#a33208', star: '#ffffff', trail: '#ffffff',
    planet: ['#ff8f61', '#e9622f'], body: ['#ffffff', '#cfd6f2'],
    card: '#ffffff', line: '#d1d9e0', text: '#1f2328', sub: '#59636e', head: '#b53a0c', key: '#953800', str: '#0a3069', cmd: '#116329', bar: '#f2683a' },
};
const MONO = "ui-monospace,SFMono-Regular,Menlo,Consolas,'Liberation Mono',monospace";
const SANS = "-apple-system,BlinkMacSystemFont,'Segoe UI','Hiragino Sans','Noto Sans JP','Yu Gothic UI',sans-serif";

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const num = (n) => n.toLocaleString('en-US');

function tokenFor(includePrivate) {
  if (!includePrivate) return process.env.GITHUB_TOKEN;
  if (!process.env.ACCESS_TOKEN) throw new Error('非公開リポジトリの集計には ACCESS_TOKEN が必要です');
  return process.env.ACCESS_TOKEN;
}

// Actions のログは公開されるので、エラーには応答の中身やパスを含めない
async function gql(query, variables, token) {
  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: { Authorization: `bearer ${token}`, 'Content-Type': 'application/json', 'User-Agent': 'profile-readme' },
    body: JSON.stringify({ query, variables }),
  });
  if (!res.ok) throw new Error(`GitHub API ${res.status}`);
  const json = await res.json();
  if (json.errors) throw new Error(`GitHub API: ${json.errors.map((e) => e.type || 'error').join(', ')}`);
  if (!json.data?.user) throw new Error(`user ${LOGIN} not found`);
  return json.data.user;
}

async function rest(path, token) {
  const res = await fetch(`https://api.github.com/${path}`, {
    headers: { Authorization: `bearer ${token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'profile-readme' },
  });
  if (res.status === 404 || res.status === 409) return null; // 消えたファイルや空のリポジトリ
  if (!res.ok) throw new Error(`GitHub API ${res.status}`);
  return res.json();
}

// 自分のリポジトリ（フォークを除く）で使っている技術を集計する
export async function collectStack() {
  const token = tokenFor(PRIVATE.stack);
  const user = await gql(
    `query($login:String!){user(login:$login){repositories(first:100,${PRIVATE.stack ? '' : 'privacy:PUBLIC,'}isFork:false,ownerAffiliations:OWNER,orderBy:{field:PUSHED_AT,direction:DESC}){nodes{name isPrivate}}}}`,
    { login: LOGIN }, token,
  );
  const repos = user.repositories.nodes.filter((r) => r.name.toLowerCase() !== LOGIN.toLowerCase());
  const perRepo = await Promise.all(repos.map(async ({ name, isPrivate }) => {
    const tree = await rest(`repos/${LOGIN}/${name}/git/trees/HEAD?recursive=1`, token);
    const paths = (tree?.tree ?? []).filter((e) => e.type === 'blob').map((e) => e.path);
    const files = {};
    for (const path of manifests(paths).slice(0, 20)) {
      const f = await rest(`repos/${LOGIN}/${name}/contents/${path.split('/').map(encodeURIComponent).join('/')}`, token);
      if (f?.content) files[path] = Buffer.from(f.content, 'base64').toString('utf8');
    }
    const found = detect(paths, files);
    if (!isPrivate) console.log(`${name}: ${found.join(', ') || '-'}`);
    return found;
  }));
  return rank(perRepo);
}

// ACCESS_TOKEN で非公開リポジトリを読めるかだけを、名前や件数を出さずに確認する
export async function checkAccess() {
  const token = process.env.ACCESS_TOKEN;
  if (!token) return 'ACCESS_TOKEN なし';
  try {
    const user = await gql(
      'query($login:String!){user(login:$login){repositories(first:10,privacy:PRIVATE,ownerAffiliations:OWNER,orderBy:{field:PUSHED_AT,direction:DESC}){nodes{name}}}}',
      { login: LOGIN }, token,
    );
    const repos = user.repositories.nodes;
    if (!repos.length) return '非公開リポジトリは見えません';
    // 空のリポジトリもあるので、どれか1つでも読めれば使えると判断する
    const trees = await Promise.all(repos.map((r) => rest(`repos/${LOGIN}/${r.name}/git/trees/HEAD`, token).catch(() => null)));
    return trees.some(Boolean) ? '非公開リポジトリの中身を読めます' : '非公開リポジトリは見えますが、中身は読めません';
  } catch (e) {
    return `確認できません (${e.message})`;
  }
}

// 言語、コミット数、活動などの数字を集計する
export async function collect(now = new Date()) {
  const token = tokenFor(PRIVATE.stats);
  const firstMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 11, 1));
  const user = await gql(
    `query($login:String!,$from:DateTime!,$to:DateTime!){user(login:$login){createdAt
      pullRequests{totalCount}
      contributionsCollection(from:$from,to:$to){contributionCalendar{weeks{contributionDays{date contributionCount}}}}}}`,
    { login: LOGIN, from: firstMonth.toISOString(), to: now.toISOString() }, token,
  );

  const days = user.contributionsCollection.contributionCalendar.weeks.flatMap((w) => w.contributionDays);
  const weekdays = Array(7).fill(0);
  let streak = 0, longest = 0;
  for (const d of days) {
    weekdays[new Date(d.date).getUTCDay()] += d.contributionCount;
    streak = d.contributionCount ? streak + 1 : 0;
    longest = Math.max(longest, streak);
  }

  const months = Array.from({ length: 12 }, (_, i) => {
    const d = new Date(Date.UTC(firstMonth.getUTCFullYear(), firstMonth.getUTCMonth() + i, 1));
    return { key: d.toISOString().slice(0, 7), count: 0 };
  });
  for (const d of days) {
    const m = months.find((x) => x.key === d.date.slice(0, 7));
    if (m) m.count += d.contributionCount;
  }

  const created = new Date(user.createdAt);
  let commits = 0, altitude = 0;
  const langs = new Map();
  for (let y = created.getUTCFullYear(); y <= now.getUTCFullYear(); y++) {
    const from = new Date(Math.max(Date.UTC(y, 0, 1), created));
    const to = new Date(Math.min(Date.UTC(y, 11, 31, 23, 59, 59), now));
    const u = await gql(
      `query($login:String!,$from:DateTime!,$to:DateTime!){user(login:$login){contributionsCollection(from:$from,to:$to){
        contributionCalendar{totalContributions}
        commitContributionsByRepository(maxRepositories:100){contributions{totalCount}
          repository{name isPrivate owner{login} primaryLanguage{name color}}}}}}`,
      { login: LOGIN, from: from.toISOString(), to: to.toISOString() }, token,
    );
    altitude += u.contributionsCollection.contributionCalendar.totalContributions;
    for (const { contributions, repository: r } of u.contributionsCollection.commitContributionsByRepository) {
      const isProfile = `${r.owner.login}/${r.name}`.toLowerCase() === `${LOGIN}/${LOGIN}`.toLowerCase();
      if ((r.isPrivate && !PRIVATE.stats) || isProfile) continue;
      commits += contributions.totalCount;
      if (!r.primaryLanguage) continue;
      const l = langs.get(r.primaryLanguage.name) || { name: r.primaryLanguage.name, color: r.primaryLanguage.color || '#8b949e', count: 0 };
      l.count += contributions.totalCount;
      langs.set(l.name, l);
    }
  }
  return {
    years: Math.floor((now - created) / (365.25 * 864e5)),
    altitude, weekdays,
    records: {
      total: days.reduce((a, d) => a + d.contributionCount, 0),
      active: days.filter((d) => d.contributionCount).length,
      longest, best: Math.max(0, ...days.map((d) => d.contributionCount)),
    },
    commits, prs: user.pullRequests.totalCount, months,
    langs: [...langs.values()].sort((a, b) => b.count - a.count).slice(0, 5),
    updated: new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Tokyo' }).format(now),
  };
}

const svg = (w, h, label, body) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(label)}">${body}</svg>\n`;
const card = (t, w, h, label, title, body) =>
  svg(w, h, label, `<rect x=".5" y=".5" width="${w - 1}" height="${h - 1}" rx="10" fill="${t.card}" stroke="${t.line}"/><text x="20" y="34" font-family="${SANS}" font-size="16" font-weight="600" fill="${t.head}">${title}</text>${body}`);

const ROCKET = `<path d="M-22 18-42 52-16 46zM22 18 42 52 16 46z" fill="#ff5a2b"/><path d="M0-66C27-38 27 14 16 48H-16C-27 14-27-38 0-66z" fill="url(#b)"/><path d="M0-66C12-54 19-40 21-25H-21C-19-40-12-54 0-66z" fill="#ff5a2b"/><circle cy="-4" r="11" fill="#1a1f4b"/><circle cy="-4" r="7" fill="#7cc8ff"/>`;
const hull = (t) => `<linearGradient id="b" x1="0" x2="1" y1="0" y2="0"><stop stop-color="${t.body[0]}"/><stop offset="1" stop-color="${t.body[1]}"/></linearGradient>`;

function header(t) {
  const stars = Array.from({ length: 46 }, (_, i) => [(i * 197 + 31) % 900, (i * 83 + 17) % 240, i])
    .filter(([x, y]) => !(x > 40 && x < 330 && y > 75 && y < 172)) // 文字に重なる星は除く
    .map(([x, y, i]) => `<circle cx="${x}" cy="${y}" r="${i % 5 ? 1.1 : 2}" opacity="${(0.4 + (i % 4) * 0.2).toFixed(1)}"/>`).join('');
  return svg(900, 250, `${LOGIN} ${PROMPT}`, `<style>.f{transform-origin:0 46px;animation:f .5s ease-in-out infinite alternate}@keyframes f{to{transform:scaleY(1.25)}}@media(prefers-reduced-motion:reduce){.f{animation:none}}</style>
<defs><linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop stop-color="${t.sky[0]}"/><stop offset="1" stop-color="${t.sky[1]}"/></linearGradient>${hull(t)}<clipPath id="k"><rect width="900" height="250" rx="12"/></clipPath></defs>
<g clip-path="url(#k)"><rect width="900" height="250" fill="url(#s)"/><g fill="${t.star}">${stars}</g>
<circle cx="800" cy="300" r="170" fill="${t.planet[0]}"/><path d="M800 130a170 170 0 0 1 170 170H860A190 190 0 0 0 740 141a170 170 0 0 1 60-11z" fill="${t.planet[1]}"/><ellipse cx="730" cy="215" rx="22" ry="9" fill="${t.planet[1]}"/>
<path d="M395 262Q480 215 560 138" stroke="${t.trail}" stroke-opacity=".4" stroke-width="16" fill="none" stroke-linecap="round"/>
<g transform="translate(606 92) rotate(48)"><g class="f"><path d="M-13 46Q0 100 13 46z" fill="#ffb13d"/><path d="M-6 46Q0 78 6 46z" fill="#fff3c9"/></g>${ROCKET}</g>
<text x="48" y="122" fill="${t.title}" font-family="${MONO}" font-weight="700" font-size="50">${esc(LOGIN)}</text><text x="50" y="160" fill="${t.prompt}" font-family="${MONO}" font-size="21">${esc(PROMPT)}</text></g>`);
}

function aboutCard(t, d) {
  const rows = about(d.years);
  const line = (i, s) => `<text x="20" y="${64 + i * 25}" font-family="${MONO}" font-size="14.5" fill="${t.text}" xml:space="preserve">${s}</text>`;
  return card(t, 400, 190, `About me: ${rows.map((r) => r.join(' ')).join(', ')}`, 'About me',
    line(0, `<tspan fill="${t.cmd}">$</tspan> cat about.sh`) +
    rows.map(([k, v], i) => line(i + 1, `<tspan fill="${t.key}">${esc(k)}</tspan>=<tspan fill="${t.str}">"${esc(v)}"</tspan>`)).join(''));
}

function statsCard(t, d) {
  const total = d.langs.reduce((a, l) => a + l.count, 0) || 1;
  let x = 20;
  const bar = d.langs.map((l) => { const w = (l.count / total) * 360; const r = `<rect x="${x.toFixed(1)}" y="48" width="${w.toFixed(1)}" height="10" fill="${esc(l.color)}"/>`; x += w; return r; }).join('');
  const legend = d.langs.map((l, i) => {
    const lx = 20 + (i % 3) * 122, ly = 82 + Math.floor(i / 3) * 22;
    return `<circle cx="${lx + 5}" cy="${ly - 5}" r="5" fill="${esc(l.color)}"/><text x="${lx + 16}" y="${ly}" font-family="${SANS}" font-size="13.5" fill="${t.text}">${esc(l.name)}</text>`;
  }).join('');
  const stat = (y, k, v) => `<text x="20" y="${y}" font-family="${SANS}" font-size="14.5" fill="${t.sub}">${k}</text><text x="380" y="${y}" text-anchor="end" font-family="${SANS}" font-size="16" font-weight="700" fill="${t.text}">${num(v)}</text>`;
  return card(t, 400, 190, `よく書く言語: ${d.langs.map((l) => l.name).join(', ')}。コミット ${d.commits}、プルリクエスト ${d.prs}`, 'よく書く言語',
    `<clipPath id="r"><rect x="20" y="48" width="360" height="10" rx="5"/></clipPath><rect x="20" y="48" width="360" height="10" rx="5" fill="${t.line}"/><g clip-path="url(#r)">${bar}</g>${legend}` +
    `<path d="M20 122H380" stroke="${t.line}"/>${stat(147, 'コミット', d.commits)}${stat(172, 'プルリクエスト', d.prs)}`);
}

// 背景に埋もれる色のロゴは文字色で描く
function visible(hex, t) {
  const lum = (h) => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const [a, b] = [lum(hex), lum(t.card)].sort((x, y) => y - x);
  return (a + 0.05) / (b + 0.05) >= 2 ? hex : t.text;
}

function stackCard(t, d) {
  const cols = 4, w = 183, gap = 12, h = 42;
  const chips = d.stack.map((s, i) => {
    const x = 20 + (i % cols) * (w + gap), y = 52 + Math.floor(i / cols) * (h + 10), icon = ICONS[s.icon];
    const logo = icon
      ? `<path transform="translate(12 11) scale(.8333)" fill="${visible(icon.hex, t)}" d="${icon.path}"/>`
      : `<circle cx="22" cy="21" r="6" fill="${t.bar}"/>`;
    return `<g transform="translate(${x} ${y})"><rect width="${w}" height="${h}" rx="8" fill="none" stroke="${t.line}"/>${logo}<text x="42" y="26" font-family="${SANS}" font-size="15" fill="${t.text}">${esc(s.name)}</text></g>`;
  }).join('');
  const rows = Math.max(1, Math.ceil(d.stack.length / cols));
  return card(t, 808, 62 + rows * (h + 10), `技術スタック: ${d.stack.map((s) => s.name).join(', ')}`, '技術スタック',
    `<text x="788" y="34" text-anchor="end" font-family="${SANS}" font-size="14" fill="${t.sub}">${PRIVATE.stack ? '' : '公開'}リポジトリから自動検出</text>${chips}`);
}

// 1コントリビューション = 1km として、どこまで飛んだかを示す
const STOPS = [['地上', 0], ['宇宙の入口', 100], ['宇宙ステーション', 400], ['静止軌道', 35786], ['月', 384400]];

function altitudeCard(t, d) {
  const km = d.altitude, x0 = 70, seg = 167, y = 84;
  const last = STOPS.length - 1;
  const i = Math.min(last - 1, STOPS.findLastIndex(([, v]) => km >= v));
  const [, a] = STOPS[i], [nextName, b] = STOPS[i + 1];
  const frac = km >= b ? 1 : a === 0 ? km / b : Math.log(km / a) / Math.log(b / a);
  const x = x0 + (i + frac) * seg;
  const stops = STOPS.map(([name, v], n) => {
    const sx = x0 + n * seg, done = km >= v;
    return `<circle cx="${sx}" cy="${y}" r="7" fill="${done ? t.bar : t.card}" stroke="${done ? t.bar : t.sub}" stroke-width="2"/><text x="${sx}" y="${y + 30}" text-anchor="middle" font-family="${SANS}" font-size="15" fill="${done ? t.text : t.sub}">${name}</text><text x="${sx}" y="${y + 50}" text-anchor="middle" font-family="${SANS}" font-size="13.5" fill="${t.sub}">${num(v)} km</text>`;
  }).join('');
  const goal = km >= STOPS[last][1] ? '月に到着！' : `${nextName}まであと ${num(b - km)} km`;
  return card(t, 808, 152, `高度計: ${num(km)} km、${goal}`, '高度計',
    `<defs>${hull(t)}</defs><text x="76" y="34" font-family="${SANS}" font-size="14" fill="${t.sub}">1コントリビューション = 1 km</text><text x="788" y="34" text-anchor="end" font-family="${SANS}" font-size="15" fill="${t.sub}"><tspan font-size="20" font-weight="700" fill="${t.text}">${num(km)} km</tspan>　${goal}</text>` +
    `<path d="M${x0} ${y}H${x0 + last * seg}" stroke="${t.line}" stroke-width="4"/><path d="M${x0} ${y}H${x.toFixed(1)}" stroke="${t.bar}" stroke-width="4"/>${stops}` +
    `<g transform="translate(${x.toFixed(1)} ${y}) rotate(90) scale(.42)"><path d="M-13 46Q0 100 13 46z" fill="#ffb13d"/>${ROCKET}</g>`);
}

function recordsCard(t, d) {
  const r = d.records;
  const cells = [['コントリビューション', r.total, ''], ['活動した日', r.active, '日'], ['最長の連続記録', r.longest, '日'], ['1日の最高記録', r.best, '回']];
  return card(t, 400, 190, `この1年のフライト記録: ${cells.map(([k, v, u]) => `${k} ${v}${u}`).join('、')}`, 'この1年のフライト記録',
    cells.map(([k, v, u], i) => {
      const x = 20 + (i % 2) * 185, y = 78 + Math.floor(i / 2) * 66;
      return `<text x="${x}" y="${y}" font-family="${SANS}" font-size="27" font-weight="700" fill="${t.text}">${num(v)}<tspan font-size="15" font-weight="400" fill="${t.sub}"> ${u}</tspan></text><text x="${x}" y="${y + 21}" font-family="${SANS}" font-size="13.5" fill="${t.sub}">${k}</text>`;
    }).join(''));
}

function weekdayCard(t, d) {
  const order = [1, 2, 3, 4, 5, 6, 0], max = Math.max(1, ...d.weekdays), step = 360 / 7;
  const top = order.reduce((a, b) => (d.weekdays[b] > d.weekdays[a] ? b : a));
  const name = (n) => '日月火水木金土'[n];
  const bars = order.map((n, i) => {
    const h = Math.max(2, (d.weekdays[n] / max) * 92), x = 20 + i * step;
    return `<rect x="${(x + 5).toFixed(1)}" y="${(148 - h).toFixed(1)}" width="${(step - 10).toFixed(1)}" height="${h.toFixed(1)}" rx="${Math.min(4, h / 2)}" fill="${t.bar}" opacity="${n === top ? 1 : 0.45}"/><text x="${(x + step / 2).toFixed(1)}" y="170" text-anchor="middle" font-family="${SANS}" font-size="14" fill="${n === top ? t.text : t.sub}">${name(n)}</text>`;
  }).join('');
  return card(t, 400, 190, `曜日別の活動: ${order.map((n) => `${name(n)} ${d.weekdays[n]}`).join('、')}`, '発射しやすい曜日', bars);
}

function activityCard(t, d) {
  const max = Math.max(1, ...d.months.map((m) => m.count));
  const step = 768 / 12;
  const bars = d.months.map((m, i) => {
    const h = Math.max(2, (m.count / max) * 84), x = 20 + i * step;
    return `<rect x="${(x + 4).toFixed(1)}" y="${(140 - h).toFixed(1)}" width="${step - 8}" height="${h.toFixed(1)}" rx="${Math.min(4, h / 2)}" fill="${t.bar}"/><text x="${x + step / 2}" y="162" text-anchor="middle" font-family="${SANS}" font-size="15" fill="${t.sub}">${Number(m.key.slice(5))}月</text>`;
  }).join('');
  return card(t, 808, 180, `この1年の月別の活動: ${d.months.map((m) => `${m.key} ${m.count}`).join(', ')}`, 'この1年の活動',
    `<text x="788" y="34" text-anchor="end" font-family="${SANS}" font-size="14" fill="${t.sub}">${d.updated} 更新</text>${bars}`);
}

export async function write(d, dir = 'assets') {
  await mkdir(dir, { recursive: true });
  for (const [name, t] of Object.entries(THEMES))
    for (const [file, fn] of Object.entries({ header, about: aboutCard, stats: statsCard, stack: stackCard, altitude: altitudeCard, records: recordsCard, weekday: weekdayCard, activity: activityCard }))
      await writeFile(`${dir}/${file}-${name}.svg`, fn(t, d));
}

if (process.argv[1]?.endsWith('generate.mjs')) {
  console.log(`ACCESS_TOKEN: ${await checkAccess()}`);
  await write({ ...(await collect()), stack: await collectStack() });
}
