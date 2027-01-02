// フォトウォークのフライヤー投稿を予約する（plan.js から毎朝呼ばれる）
//   ・開催の2週間前の夜（リーチが伸びやすい21:00）に、普段の投稿ペースとは別枠で1回
//   ・複数枚投稿：1枚目=サイトのフライヤー画像、2枚目以降=過去の回の写真（参加者の様子→作例→カフェ交流）
//   ・キャプション＝サイトの投稿文（tpw-site の build.mjs の instagramText）と同じ
//   ・すでにインスタに同じ回の告知が出ていたら作らない（手で投稿した回と二重にならないように）
const fs = require("fs");
const path = require("path");
const sharp = require("sharp");
sharp.cache(false);

const POST_TIME = "21:00"; // 夜はインスタを見る人が一番多い時間帯
const LEAD_DAYS = 14; // オープンチャットがまだ無い回：何日前に告知するか
const LEAD_DAYS_READY = 45; // オープンチャットができている回：すぐ告知を始める（近い回から1日1回ずつ。本人の指示 2026-12-22）
const MIN_DAYS = 3; // 開催まで3日を切っていたらもう告知しない
const CREATE_AHEAD_DAYS = 4;
// ストーリー：開催の何日前に出すか（日数 → 時刻）。2週間前はフィードのフライヤー（21:00）の後にシェアする形
const STORY_DAYS = [
  [14, "21:30"],
  [7, "20:00"],
  [3, "20:00"],
  [1, "20:00"],
]; // 投稿予定日の何日前に予約を作るか（直前にサイトの文言が直っても反映されるように）

const pad = (n) => String(n).padStart(2, "0");
const jstNow = () => new Date(Date.now() + 9 * 3600e3);
const ymd = (d) => d.toISOString().slice(0, 10);
const addDays = (day, n) => ymd(new Date(Date.parse(day + "T00:00:00Z") + n * 864e5));

// 過去の回の写真から、雰囲気が伝わる順に選ぶ（回ごとに違う組み合わせになるよう、開催日で回す）
function pickPastPhotos(tpwDir, seed, exceptDate) {
  const dir = path.join(tpwDir, "data", "logs");
  const all = [];
  for (const f of fs.readdirSync(dir).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f))) {
    const l = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"));
    for (const p of l.photos || []) if (fs.existsSync(path.join(tpwDir, p.src)) && l.date !== exceptDate) all.push({ ...p, date: l.date });
  }
  const isCafe = (p) => /カフェ|交流|見せ合|乾杯/.test(p.alt);
  const isPeople = (p) => /参加者|構える|撮影する|集合/.test(p.alt) && !isCafe(p);
  let n = 0;
  for (const c of seed) n = (n * 31 + c.charCodeAt(0)) >>> 0;
  const rot = (arr) => (arr.length ? [...arr.slice(n % arr.length), ...arr.slice(0, n % arr.length)] : arr);
  const out = [];
  const used = new Set();
  const take = (list, k) => {
    for (const p of rot(list)) {
      if (out.length >= 7 || k <= 0) break;
      if (used.has(p.date)) continue; // なるべく違う回から
      out.push(p);
      used.add(p.date);
      k--;
    }
  };
  take(all.filter(isPeople), 2);
  take(all.filter((p) => !isPeople(p) && !isCafe(p)), 3);
  take(all.filter(isCafe), 1);
  return out;
}

// 4:5（1440×1800）に揃える。横長の写真は大事な所を残して切る
async function to45(src, dest) {
  await sharp(fs.readFileSync(src))
    .rotate()
    .resize(1440, 1800, { fit: "cover", position: sharp.strategy.attention, withoutEnlargement: false })
    .toColorspace("srgb")
    .jpeg({ quality: 95, chromaSubsampling: "4:4:4", mozjpeg: true })
    .toFile(dest);
}

// ストーリー用（1080×1920）。背景はフライヤーをぼかして暗くしたもの、真ん中にフライヤー
// 上下はインスタの表示（名前・返信欄）と重ならないよう余白をとる。フライヤーの下（y=1390〜）に、投稿直前に「残りN名」を重ねる
async function toStory(src, dest) {
  const buf = fs.readFileSync(src);
  const bg = await sharp(buf).resize(1080, 1920, { fit: "cover" }).blur(45).modulate({ brightness: 0.5 }).toBuffer();
  const fg = await sharp(buf).resize(880, 1100, { fit: "cover" }).toBuffer();
  await sharp(bg)
    .composite([{ input: fg, left: 100, top: 250 }])
    .toColorspace("srgb")
    .jpeg({ quality: 92, chromaSubsampling: "4:4:4", mozjpeg: true })
    .toFile(dest);
}

// ---- サイト案内のストーリー（週3回）----
// 「今後の予定はプロフィールのリンク先のサイトで見られる・予約もサイトからできる」を定期的に知らせる（本人の指示 2026-12-24）
// ストーリーは自動投稿だとリンクのスタンプが貼れないので、「プロフィールのリンクから」と文字で案内する
const SITE_STORY_DOWS = [1, 3, 5]; // 月・水・金（2027-01-02 に週1回の水曜から増やした。本人「もう少し頻度多めで」）
const SITE_STORY_TIME = "12:30"; // 各回の告知ストーリー（20:00・21:30）と重ならない昼の時間
const SITE_STORY_MAX = 6; // 一覧に出す回の数
const xml = (t) => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
// サイト案内の背景：活動記録の写真から、人が主役でない街の写真を日ごとに替える。季節の行事（クリスマス・ハロウィン・紅葉・祭り）・看板のアップの写真は外す（本人「背景の写真は回ごとに変えて」2027-01-02）
//   暗くして軽くぼかして使う。候補が無ければ今までの1枚（photographer.jpg）
// サイト案内ストーリーの背景に使う写真（tpw-site の images の中）。
// 目で見て選んだ街の景色・夜景だけ。看板や文字のアップ・人物・動物・季節もの（紅葉・ハロウィンなど）は入れない。
// 新しい回の写真を足すときは、同じ基準で選んでここに名前を足す。
const SITE_BG = [
  "nishishinjuku-vol3-tocho",
  "azabu-vol5-neon",
  "azabu-vol5-tower",
  "tokyostation-vol9-station",
  "tokyostation-vol9-tracks",
  "tokyostation-vol9-snap",
  "shimokita-vol10-moon",
  "shimokita-vol10-reflection",
  "tokyotower-vol11-trails",
  "tokyotower-vol11-avenue",
  "tokyotower-vol11-lookup",
  "tokyotower-vol11-taxi",
  "asakusa-vol13-yakatabune",
  "asakusa-vol13-pagoda",
  "omotesando-vol14-facade",
  "omotesando-vol14-glass",
  "tama-vol15-corridor",
  "tama-vol15-lights",
  "nezu-vol16-torii-path",
  "nezu-vol16-pond",
  "nezu-vol16-romon-detail",
  "nezu-vol16-yanaka-ginza-steps",
  "nakano-vol17-sunmall-arcade",
  "nakano-vol17-hyakken-yokocho",
  "kagurazaka-vol18-black-fence",
  "kagurazaka-vol18-stone-alley",
  "shinjukugyoen-vol19-ducks-wake",
  "shinjukugyoen-vol19-sunset-tower",
  "yurakucho-vol20-neon-taxi",
  "jingugaien-vol21-sunset-skyline",
  "minatomirai-vol22-nippon-maru-landmark",
  "minatomirai-vol22-nippon-maru-front",
  "minatomirai-vol22-red-landmark-tower",
  "minatomirai-vol22-illuminated-boat",
  "minatomirai-vol22-ferris-wheel-clock",
  "minatomirai-vol22-purple-wheel-reflection",
  "minatomirai-vol22-searchlights",
  "kichijoji-vol23-swan-boats-pond",
  "kichijoji-vol23-rowboats-pier",
  "kichijoji-vol23-lanterns-smoke",
];

function pickSiteBg(tpwDir, day) {
  const fallback = path.join(tpwDir, "images", "photographer.jpg");
  try {
    const all = SITE_BG.map((n) => path.join(tpwDir, "images", n + ".jpg")).filter((f) => fs.existsSync(f));
    if (!all.length) return fallback;
    const n = Math.floor(Date.parse(day + "T00:00:00Z") / 864e5);
    return all[(n * 7) % all.length]; // 7つ飛ばしで、続けて同じ回の写真にならないように
  } catch {
    return fallback;
  }
}

async function toSiteStory(list, bgFile, dest) {
  const FONT = "'Yu Gothic','Yu Gothic UI','Meiryo','Noto Sans JP',sans-serif";
  const DOW = ["日", "月", "火", "水", "木", "金", "土"];
  const rows = list.slice(0, SITE_STORY_MAX).map((e, i) => {
    const d = new Date(e.date + "T00:00:00Z");
    const y = 730 + i * 98;
    const place = String(e.place || e.title || "").replace(/（.*$/, "");
    return `<text x="110" y="${y}" font-size="50" font-weight="700" fill="#fff">${d.getUTCMonth() + 1}/${d.getUTCDate()}<tspan font-size="34" font-weight="400">（${DOW[d.getUTCDay()]}）</tspan></text><text x="370" y="${y}" font-size="${place.length > 9 ? 34 : 46}" font-weight="700" fill="#fff">${xml(place)}</text><text x="970" y="${y}" font-size="36" fill="#d8d8d8" text-anchor="end">${xml(e.start || "")}〜</text><rect x="110" y="${y + 30}" width="860" height="1" fill="#ffffff" opacity="0.28"/>`;
  });
  const end = 730 + rows.length * 98;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1920" font-family="${FONT}">
<text x="110" y="330" font-size="28" fill="#d8d8d8" letter-spacing="6" font-family="Arial,sans-serif">TOKYO PHOTO WALK CIRCLE</text>
<text x="110" y="440" font-size="74" font-weight="700" fill="#fff">今後の予定は</text>
<text x="110" y="540" font-size="74" font-weight="700" fill="#fff">サイトで見られます</text>
<rect x="110" y="600" width="90" height="6" fill="#fff"/>
${rows.join("\n")}
<rect x="110" y="${end + 10}" width="860" height="120" rx="60" fill="#000" stroke="#fff" stroke-width="2"/>
<text x="540" y="${end + 87}" font-size="46" font-weight="700" fill="#fff" text-anchor="middle">予約もサイトからできます</text>
<text x="540" y="${end + 210}" font-size="38" fill="#fff" text-anchor="middle">プロフィールのリンクからどうぞ</text>
<text x="540" y="${end + 270}" font-size="32" fill="#d8d8d8" text-anchor="middle" font-family="Arial,sans-serif">tokyo-photowalk.com</text>
</svg>`;
  const bg = await sharp(fs.readFileSync(bgFile)).rotate().resize(1080, 1920, { fit: "cover" }).blur(6).modulate({ brightness: 0.26 }).toBuffer();
  await sharp(bg).composite([{ input: Buffer.from(svg) }]).toColorspace("srgb").jpeg({ quality: 92, chromaSubsampling: "4:4:4", mozjpeg: true }).toFile(dest);
}

// いつものフライヤーの2枚目以降の写真：インスタの最新のフライヤー投稿（複数枚）からそのまま取る
//   assets/flyer-set/ に保存（新しいフライヤー投稿を手で出したら、次の朝その写真に入れ替わる）
async function standardSet(root, igUserId, token) {
  const dir = path.join(root, "assets", "flyer-set");
  const metaPath = path.join(dir, "source.json");
  const meta = fs.existsSync(metaPath) ? JSON.parse(fs.readFileSync(metaPath, "utf8")) : null;
  try {
    const G = "https://graph.facebook.com/v26.0";
    const m = await (await fetch(`${G}/${igUserId}/media?fields=id,caption,media_type&limit=30&access_token=${token}`)).json();
    const post = (m.data || []).find((x) => x.media_type === "CAROUSEL_ALBUM" && /｜東京フォトウォークサークル/.test((x.caption || "").split("\n")[0]));
    if (post && post.id !== meta?.id) {
      const c = await (await fetch(`${G}/${post.id}/children?fields=media_type,media_url&access_token=${token}`)).json();
      const kids = (c.data || []).slice(1).filter((x) => x.media_type === "IMAGE" && x.media_url);
      if (kids.length >= 3) {
        fs.rmSync(dir, { recursive: true, force: true });
        fs.mkdirSync(dir, { recursive: true });
        for (const [i, k] of kids.entries()) fs.writeFileSync(path.join(dir, `${i + 1}.jpg`), Buffer.from(await (await fetch(k.media_url)).arrayBuffer()));
        fs.writeFileSync(metaPath, JSON.stringify({ id: post.id, title: (post.caption || "").split("\n")[0], count: kids.length, at: new Date().toISOString() }, null, 2));
        console.log(`  フライヤーの写真セットを更新（${kids.length}枚）`);
      }
    }
  } catch (e) {
    console.log("  フライヤーの写真セットを確認できませんでした: " + e.message);
  }
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((x) => /^\d+\.jpg$/.test(x)).sort((a, b) => parseInt(a) - parseInt(b)).map((x) => path.join(dir, x));
}

// インスタに同じ回の告知がもう出ているか（キャプションの1行目にタイトルが入っている）
async function alreadyOnInstagram(igUserId, token, title) {
  if (!token) return false;
  try {
    const r = await fetch(`https://graph.facebook.com/v26.0/${igUserId}/media?fields=caption&limit=50&access_token=${token}`);
    const j = await r.json();
    return (j.data || []).some((m) => (m.caption || "").split("\n")[0].includes(title));
  } catch {
    return false;
  }
}

// 予約を作る。戻り値: { add: [新しい予約], files: [画像パス] }
// 協賛の特別回（Tinder協賛など）は、告知のフライヤーもストーリーも自動では出さない。
// 協賛の回のSNS投稿は「Tinder協賛」と書き、出す前に相手（運営事務局）に見せる決まりなので、文面と画像を本人が決めてから手で予約する。
// 回のデータに sponsor_sns: true を入れると、ふだんの回と同じように自動で出る
const sponsorHold = (e) => !!e.sponsor && !e.sponsor_sns;
async function planFlyers({ root, tpwDir, specials, postedIds, secrets, eventPlaceName }) {
  const { build, instagramText, threadsText } = await import("file:///" + path.join(tpwDir, "scripts", "build.mjs").replace(/\\/g, "/"));
  const { events } = build({ write: false });
  const now = jstNow();
  const today = ymd(now);
  const nowMin = now.getUTCHours() * 60 + now.getUTCMinutes();
  const taken = new Set(specials.filter((s) => s.kind === "flyer").map((s) => s.postAt.slice(0, 10)));
  const add = [];
  const files = [];
  const upcoming = events
    .filter((e) => !e.ended && e.status !== "cancelled" && e.status !== "wip" && !sponsorHold(e) && e.flyer && e.date >= addDays(today, MIN_DAYS)) // wip＝工事中（内容を調整中）の回は告知しない
    .sort((a, b) => a.date.localeCompare(b.date));
  for (const e of upcoming) {
    const id = `flyer-${e.date}`;
    if (specials.some((s) => s.id === id) || postedIds.has(id)) continue;
    // 投稿日：オープンチャットができている回はすぐ（近い回から1日1回）、まだの回は2週間前の21:00。もう過ぎていたら次の21:00。フライヤー同士は同じ日に重ねない
    let day = addDays(e.date, -(e.openchat ? LEAD_DAYS_READY : LEAD_DAYS));
    const late = nowMin > 20 * 60 + 30 ? addDays(today, 1) : today;
    if (day < late) day = late;
    while (taken.has(day)) day = addDays(day, 1);
    if (day > addDays(e.date, -MIN_DAYS)) continue;
    if (day > addDays(today, CREATE_AHEAD_DAYS)) continue; // まだ先 → 近くなったら作る
    if (await alreadyOnInstagram(secrets.igUserId, secrets.igToken, e.title)) {
      console.log(`  フライヤー ${e.date} ${e.title}: インスタに告知済みなので作りません`);
      continue;
    }
    const dir = `specials/${id}`;
    fs.mkdirSync(path.join(root, dir), { recursive: true });
    const images = [];
    await to45(path.join(tpwDir, e.flyer), path.join(root, dir, "1.jpg"));
    images.push(`${dir}/1.jpg`);
    // 2枚目以降：いつものフライヤーの写真セット（無ければ過去の活動記録から選ぶ）
    const set = await standardSet(root, secrets.igUserId, secrets.igToken);
    const past = set.length ? set.map((p) => ({ file: p, alt: "いつもの写真" })) : pickPastPhotos(tpwDir, e.date, e.date).map((p) => ({ file: path.join(tpwDir, p.src), alt: p.alt }));
    for (const [i, p] of past.entries()) {
      const f = `${dir}/${i + 2}.jpg`;
      await to45(p.file, path.join(root, f));
      images.push(f);
    }
    await sharp(fs.readFileSync(path.join(root, images[0]))).resize({ width: 480 }).jpeg({ quality: 78 }).toFile(path.join(root, dir, "thumb.jpg"));
    files.push(...images, `${dir}/thumb.jpg`);
    taken.add(day);
    add.push({
      id,
      kind: "flyer",
      eventDate: e.date,
      title: e.title,
      postAt: `${day}T${POST_TIME}:00+09:00`,
      images,
      thumb: `${dir}/thumb.jpg`,
      caption: instagramText(e),
      threadsText: threadsText(e),
      locationName: eventPlaceName(e),
      past: past.map((p) => p.alt),
      skipped: false,
    });
    console.log(`  ✓ フライヤー予約 ${day} ${POST_TIME}  ${e.title}（開催 ${e.date}・${images.length}枚）`);
  }

  // ---- ストーリー（満席・募集終了の回は出さない） ----
  const updates = {}; // 予約済みのストーリーで、満席などになった回 → 投稿しない
  const closed = (e) => e.full || sponsorHold(e) || e.status === "closed" || e.status === "wip" || e.status === "cancelled" || e.status === "ended";
  for (const sp of specials) {
    if (sp.kind !== "story" || sp.skipped) continue;
    if (!sp.eventDate) continue; // サイト案内のストーリーは回にひも付かない（ここで止めない。2027-01-02 まで誤って「満席・募集終了」で止まっていた）
    const e = events.find((x) => x.date === sp.eventDate);
    if (!e || closed(e)) updates[sp.id] = { skipped: true, skipReason: "満席・募集終了" };
  }
  // 工事中（内容を調整中）にした回は、予約済みのフライヤー告知も止める。
  // 工事中を外しても自動では戻さない（内容が変わっているかもしれない）→ specials.json からその回の flyer- を消すと、その時の内容で作り直される
  for (const sp of specials) {
    if (sp.kind !== "flyer" || sp.skipped) continue;
    const e = events.find((x) => x.date === sp.eventDate);
    if (e && e.status === "wip") updates[sp.id] = { skipped: true, skipReason: "工事中" };
  }
  for (const e of events.filter((x) => !x.ended && x.flyer && !closed(x) && x.date > today)) {
    for (const [n, time] of STORY_DAYS) {
      const day = addDays(e.date, -n);
      const id = `story-${e.date}-${n}`;
      if (specials.some((x) => x.id === id) || postedIds.has(id)) continue;
      if (day < today || day > addDays(today, CREATE_AHEAD_DAYS)) continue;
      if (day === today && nowMin > +time.slice(0, 2) * 60 + +time.slice(3) + 60) continue; // 今日の分でもう時間が過ぎた
      const dir = `specials/${id}`;
      fs.mkdirSync(path.join(root, dir), { recursive: true });
      await toStory(path.join(tpwDir, e.flyer), path.join(root, dir, "story.jpg"));
      await sharp(fs.readFileSync(path.join(root, dir, "story.jpg"))).resize({ width: 300 }).jpeg({ quality: 78 }).toFile(path.join(root, dir, "thumb.jpg"));
      files.push(`${dir}/story.jpg`, `${dir}/thumb.jpg`);
      add.push({
        id,
        kind: "story",
        eventDate: e.date,
        title: `${e.title}（${n === 1 ? "前日" : n + "日前"}）`,
        postAt: `${day}T${time}:00+09:00`,
        images: [`${dir}/story.jpg`],
        thumb: `${dir}/thumb.jpg`,
        caption: "",
        skipped: false,
      });
      console.log(`  ✓ ストーリー予約 ${day} ${time}  ${e.title}（${n}日前）`);
    }
  }

  // ---- サイト案内のストーリー（月・水・金の昼に1回ずつ。募集中の回が1つも無い週は出さない） ----
  for (let i = 0; i <= CREATE_AHEAD_DAYS; i++) {
    const day = addDays(today, i);
    if (!SITE_STORY_DOWS.includes(new Date(day + "T00:00:00Z").getUTCDay())) continue;
    const id = `story-site-${day}`;
    if (specials.some((x) => x.id === id) || postedIds.has(id)) continue;
    if (day === today && nowMin > +SITE_STORY_TIME.slice(0, 2) * 60 + +SITE_STORY_TIME.slice(3)) continue;
    const list = events.filter((x) => !x.ended && !closed(x) && x.date > day).sort((a, b) => a.date.localeCompare(b.date));
    if (!list.length) continue;
    const dir = `specials/${id}`;
    fs.mkdirSync(path.join(root, dir), { recursive: true });
    await toSiteStory(list, pickSiteBg(tpwDir, day), path.join(root, dir, "story.jpg"));
    await sharp(fs.readFileSync(path.join(root, dir, "story.jpg"))).resize({ width: 300 }).jpeg({ quality: 78 }).toFile(path.join(root, dir, "thumb.jpg"));
    files.push(`${dir}/story.jpg`, `${dir}/thumb.jpg`);
    add.push({ id, kind: "story", title: "サイト案内（今後の予定・予約）", postAt: `${day}T${SITE_STORY_TIME}:00+09:00`, images: [`${dir}/story.jpg`], thumb: `${dir}/thumb.jpg`, caption: "", skipped: false });
    console.log(`  ✓ ストーリー予約 ${day} ${SITE_STORY_TIME}  サイト案内（今後の予定 ${Math.min(list.length, SITE_STORY_MAX)}回分）`);
  }
  return { add, files, updates };
}

module.exports = { planFlyers, POST_TIME, standardSet, to45, toSiteStory, pickSiteBg };
