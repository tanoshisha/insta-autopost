-- メニュー「仕事の写真をAIレタッチ（自然な仕上げ・公開なし）」
--   仕事（クライアント）の写真用。インスタ用の作風（深い黒・色づけ）は使わず、白は白く・肌は自然に仕上げる。
--   どこにも公開・書き出ししない（Lightroom の中で現像設定を当てるだけ。同期中のアルバムならクラウドにも反映される）。
--   対象：classic-work.tsv（1行に1枚、写真の uuid。PC 側で用意）があればその写真。無ければ、いま選択している写真。
--   classic-work.tsv の1行目が redo なら、レタッチ済みの写真もやり直す（無ければ未レタッチの写真だけ）。
local LrApplication = import "LrApplication"
local LrTasks = import "LrTasks"
local LrDialogs = import "LrDialogs"
local LrFileUtils = import "LrFileUtils"
local LrProgressScope = import "LrProgressScope"
local Common = require "Common"

local LIST = Common.ROOT .. "\\classic-work.tsv"

LrTasks.startAsyncTask(function()
  local catalog = LrApplication.activeCatalog()
  local photos, redo, fromList, missing = {}, false, false, 0
  local f = io.open(LIST, "r")
  if f then
    fromList = true
    for line in f:lines() do
      local u = line:gsub("%s+$", ""):match("^(%S+)")
      if u == "redo" then redo = true
      elseif u and u ~= "" and u:sub(1, 1) ~= "#" then
        local p = catalog:findPhotoByUuid(u)
        if p then photos[#photos + 1] = p else missing = missing + 1 end
      end
    end
    f:close()
  else
    photos = catalog:getTargetPhotos()
    redo = true -- 自分で選んだ写真は、レタッチ済みでもやり直す
  end
  if #photos == 0 then return LrDialogs.message("仕事の写真をAIレタッチ", "対象の写真がありません（写真を選んでから実行してください）") end

  local todo, skipped = {}, 0
  for _, p in ipairs(photos) do
    if redo or Common.isUnedited(p) then todo[#todo + 1] = p else skipped = skipped + 1 end
  end
  if #todo == 0 then return LrDialogs.message("仕事の写真をAIレタッチ", "どの写真もレタッチ済みなので、何もしていません") end
  if not fromList and #todo > 20 then
    local r = LrDialogs.confirm(#todo .. "枚をAIレタッチします（時間がかかります）。よいですか？", nil, "実行", "やめる")
    if r ~= "ok" then return end
  end

  -- 24枚ずつ進める（枚数が多い時、途中で止まっても済んだ分は残る。もう一度押せば、未レタッチの続きから再開する）
  local CHUNK = 24
  local progress = LrProgressScope({ title = "NAOE 仕事の写真をAIレタッチ（" .. #todo .. "枚）" })
  Common.log("仕事レタッチ " .. #todo .. "枚（飛ばした " .. skipped .. "枚）")
  local total, people, fails, stopped, lastErr = 0, 0, 0, false, nil
  for i = 1, #todo, CHUNK do
    if progress:isCanceled() then stopped = true break end
    local part = {}
    for k = i, math.min(i + CHUNK - 1, #todo) do part[#part + 1] = todo[k] end
    progress:setPortionComplete(i - 1, #todo)
    local ok, n, msg = LrTasks.pcall(Common.run, part, progress, nil, { style = "work" })
    if ok and type(n) == "number" and n > 0 then
      total = total + n
      people = people + (tonumber(tostring(msg):match("人物 (%d+)枚")) or 0)
      fails = 0
    else
      -- 失敗（AIの利用上限・通信など）。2回続いたら止める（続きは後でもう一度押す）
      lastErr = tostring(ok and msg or n)
      Common.log("仕事レタッチ 失敗: " .. lastErr)
      fails = fails + 1
      if fails >= 2 then stopped = true break end
    end
  end
  progress:done()
  local left = #todo - total
  Common.log("仕事レタッチ 完了 " .. total .. "枚（人物 " .. people .. "枚）／残り " .. left .. "枚")
  -- 全部済んだ時だけ、一覧を「済み」にする（残りがある時は、もう一度押せば続きから）
  if fromList and left == 0 then
    if LrFileUtils.exists(LIST .. ".done") then LrFileUtils.delete(LIST .. ".done") end
    LrFileUtils.move(LIST, LIST .. ".done")
  end
  LrDialogs.message("NAOE 仕事の写真をAIレタッチ",
    total .. "枚をレタッチしました（人物 " .. people .. "枚 / 人物なし " .. (total - people) .. "枚）"
    .. (left > 0 and ("\n\n残り " .. left .. "枚" .. (stopped and "（途中で止まりました）" or "") .. "。もう一度このメニューを押すと続きから再開します。" .. (lastErr and ("\n理由: " .. lastErr) or "")) or "")
    .. (skipped > 0 and ("\n\nレタッチ済みで飛ばした写真: " .. skipped .. "枚") or "")
    .. (missing > 0 and ("\n見つからなかった写真: " .. missing .. "枚") or ""))
end)
