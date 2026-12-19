// make-work-presets.js — 仕事（クライアント）の人物写真用のプリセットを作る（2026-11-14 行政書士事務所の撮影で追加）
//   インスタ用の「NAOE ポートレート」と違い、全体の色や明るさは一切入れない（カラーグレーディングなし）。
//   入っているのは Lightroom の「人物を選択」AIマスクだけ：
//     NAOE 仕事 人物          … 顔の肌をごく軽くなめらかに（テクスチャ-12・明瞭度-5。作り物っぽくしない）
//     人物+1〜3 … 人物全体を明るく（+0.3 / +0.6 / +0.9EV。人物のハイライトは少し抑える）
//     手-1     … 体の肌（手・腕・首）を少し暗く（顔より手が明るい時）
//     背景-1   … 人物以外を少し暗く（背景が人物より明るい時）
//   名前の例：「NAOE 仕事 人物+2 背景-1」。全体の値は classic-ai-retouch.js（work）が1枚ずつ決める
//   node make-work-presets.js → %APPDATA%\Adobe\CameraRaw\Settings に保存（Lightroom Classic を再起動すると出てくる）
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const DIR = path.join(process.env.APPDATA, "Adobe", "CameraRaw", "Settings");
const BASE_NAME = "NAOE 仕事 人物";
// 同じ名前のプリセットは UUID を引き継ぐ（作り直しても Lightroom の中で別物にならない）
const uuidOf = (file) => {
  try {
    return fs.readFileSync(file, "utf8").match(/crs:UUID="([0-9A-F]+)"/)[1];
  } catch {
    return crypto.randomBytes(16).toString("hex").toUpperCase();
  }
};
const sync = (s) => crypto.createHash("md5").update(s).digest("hex").toUpperCase();

function correction(name, mask, { ev = 0, hi = 0, sh = 0, wh = 0, tex = 0, cla = 0, inverted = false }) {
  return `     <rdf:li>
      <rdf:Description
       crs:What="Correction"
       crs:CorrectionAmount="1"
       crs:CorrectionActive="true"
       crs:CorrectionName="${name}"
       crs:CorrectionSyncID="${sync("c:" + name)}"
       crs:LocalExposure2012="${(ev / 4).toFixed(4)}"
       crs:LocalContrast2012="0"
       crs:LocalHighlights2012="${hi}"
       crs:LocalShadows2012="${sh}"
       crs:LocalWhites2012="${wh}"
       crs:LocalBlacks2012="0"
       crs:LocalClarity2012="${cla}"
       crs:LocalDehaze="0"
       crs:LocalTexture="${tex}"
       crs:LocalSaturation="0"
       crs:LocalTemperature="0"
       crs:LocalTint="0"
       crs:LocalCurveRefineSaturation="100">
      <crs:CorrectionMasks>
       <rdf:Seq>
        <rdf:li
         crs:What="Mask/Image"
         crs:MaskActive="true"
         crs:MaskName="${mask.name}"
         crs:MaskBlendMode="0"
         crs:MaskInverted="${inverted}"
         crs:MaskSyncID="${sync("m:" + name)}"
         crs:MaskValue="1"
         crs:MaskVersion="1"
         crs:MaskSubType="3"
         crs:MaskSubCategoryID="${mask.id}"/>
       </rdf:Seq>
      </crs:CorrectionMasks>
      </rdf:Description>
     </rdf:li>
`;
}
const PERSON = { name: "人物全体", id: 1 };
const FACE = { name: "顔の肌", id: 2 };
const BODY = { name: "体の肌", id: 3 };
const LIFT = { 1: 0.3, 2: 0.6, 3: 0.9 };

function preset(name, corrections) {
  const file = path.join(DIR, `${name}.xmp`);
  const xml = `<x:xmpmeta xmlns:x="adobe:ns:meta/" x:xmptk="Adobe XMP Core 7.0-c000 1.000000, 0000/00/00-00:00:00        ">
 <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
  <rdf:Description rdf:about=""
    xmlns:crs="http://ns.adobe.com/camera-raw-settings/1.0/"
   crs:PresetType="Normal"
   crs:Cluster=""
   crs:UUID="${uuidOf(file)}"
   crs:SupportsAmount="False"
   crs:SupportsColor="True"
   crs:SupportsMonochrome="True"
   crs:SupportsHighDynamicRange="True"
   crs:SupportsNormalDynamicRange="True"
   crs:SupportsSceneReferred="True"
   crs:SupportsOutputReferred="False"
   crs:RequiresRGBTables="False"
   crs:CameraModelRestriction=""
   crs:Copyright=""
   crs:ContactInfo=""
   crs:Version="18.7"
   crs:ProcessVersion="15.4"
   crs:HasSettings="True">
   <crs:Name>
    <rdf:Alt>
     <rdf:li xml:lang="x-default">${name}</rdf:li>
    </rdf:Alt>
   </crs:Name>
   <crs:ShortName>
    <rdf:Alt>
     <rdf:li xml:lang="x-default"/>
    </rdf:Alt>
   </crs:ShortName>
   <crs:SortName>
    <rdf:Alt>
     <rdf:li xml:lang="x-default"/>
    </rdf:Alt>
   </crs:SortName>
   <crs:Group>
    <rdf:Alt>
     <rdf:li xml:lang="x-default">NAOE 仕事</rdf:li>
    </rdf:Alt>
   </crs:Group>
   <crs:Description>
    <rdf:Alt>
     <rdf:li xml:lang="x-default">仕事の人物写真用（人物のAIマスクだけ。全体の色は変えない）</rdf:li>
    </rdf:Alt>
   </crs:Description>
   <crs:MaskGroupBasedCorrections>
    <rdf:Seq>
${corrections}    </rdf:Seq>
   </crs:MaskGroupBasedCorrections>
  </rdf:Description>
 </rdf:RDF>
</x:xmpmeta>
`;
  fs.writeFileSync(file, xml);
}

let n = 0;
for (const lift of [0, 1, 2, 3])
  for (const hand of [0, 1])
    for (const bg of [0, 1]) {
      const parts = [];
      let c = correction("顔の肌を整える", FACE, { tex: -0.12, cla: -0.05 });
      if (lift) (parts.push(`人物+${lift}`), (c += correction("人物を明るく", PERSON, { ev: LIFT[lift], hi: -0.1 - lift * 0.05, sh: 0.05 * lift })));
      if (hand) (parts.push("手-1"), (c += correction("手・腕を抑える", BODY, { ev: -0.3, hi: -0.25, wh: -0.1 })));
      if (bg) (parts.push("背景-1"), (c += correction("背景を抑える", PERSON, { ev: -0.3, hi: -0.3, wh: -0.15, inverted: true })));
      preset([BASE_NAME, ...parts].join(" "), c);
      n++;
    }
console.log(`仕事用の人物プリセット ${n}個を作りました（グループ「NAOE 仕事」）`);
