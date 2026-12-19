-- Classic を開いている間、10分ごとに:
--   ・処理済みの写真を「インスタ投稿（処理済み）」へ移す（常に）
--   ・TPWブログ：開催回のコレクションを用意し、入れ終わった写真（10分変化なし）を記事の下書きにする（常に）
--   ・自動レタッチがオンの時（メニューで切り替え）:
--       「インスタ投稿」の未レタッチ写真 と、カメラから取り込んだ未レタッチのRAW をAIレタッチ
--   ・D:/スクールフォト の未レタッチのRAWは、いつでも自動レタッチ（外部のAIは使わない）
local LrTasks = import "LrTasks"
local Common = require "Common"
local Tpw = require "Tpw"
local Reels = require "Reels"

LrTasks.startAsyncTask(function()
  LrTasks.sleep(90) -- 起動直後は待つ
  -- 同期が止まった写真の一覧があれば、起動時に一度だけやり直す（classic-resync.txt。PC の find-stuck-sync.js が作る）
  local okRs, errRs = LrTasks.pcall(Common.resync)
  if not okRs then Common.log("同期のやり直し: " .. tostring(errRs)) end
  local okFx, errFx = LrTasks.pcall(Common.fixInstaCollection)
  if not okFx then Common.log("インスタ投稿をまとめる: " .. tostring(errFx)) end
  local fails, loops = 0, 0
  while true do
    local okMove, err = LrTasks.pcall(Common.moveProcessed)
    if not okMove then Common.log("移動エラー: " .. tostring(err)) end
    if loops % 36 == 0 then -- コレクションの用意は6時間に1回で十分
      local okE, errE = LrTasks.pcall(Tpw.ensureCollections)
      if not okE then Common.log("TPWコレクション: " .. tostring(errE)) end
      -- AIの点数を星に（採点が進んだ分も6時間ごとに反映）
      local okC, errC = LrTasks.pcall(Common.applyScores)
      if not okC then Common.log("点数を星に: " .. tostring(errC)) end
    end
    -- リールの回ごとのコレクションは、クラウドの「リール」アルバムに切り替えたのでやめた（2026-11-01。エラーが毎回出ていた）
    local okT, errT = LrTasks.pcall(Tpw.sync, false)
    if not okT then Common.log("TPWブログ: " .. tostring(errT)) end
    -- スクールフォトは自動レタッチのオン・オフに関係なく、取り込んだら毎回（外部のAIは使わない）
    -- （.work/classic/school-auto.off がある間は止める。2026-11-12 本人の希望で停止中）
    local okS, nS = true, 0
    if Common.schoolAutoOn() then
      okS, nS = LrTasks.pcall(Common.runSchool, nil)
      if not okS then Common.log("スクールフォト: " .. tostring(nS)) end
    end
    local ok, n = true, 0
    if Common.autoOn() then
      ok, n = LrTasks.pcall(Common.run, nil, nil)
      if ok then ok, n = LrTasks.pcall(Common.runImported, nil) end
      -- 過去の写真のレタッチし直し（一覧の順に少しずつ。一覧が空なら何もしない）
      if ok and (type(n) ~= "number" or n == 0) then ok, n = LrTasks.pcall(Common.runList, 6, nil) end
    end
    if not ok then
      fails = fails + 1
      Common.log("自動実行エラー: " .. tostring(n))
    else
      fails = 0
    end
    loops = loops + 1
    -- 取り込み直後でまだ残っていそうなら早めに次へ、失敗が続く時は間隔をあける
    LrTasks.sleep(fails > 0 and math.min(3600, 600 * fails) or (((type(n) == "number" and n > 0) or (okS and type(nS) == "number" and nS > 0)) and 30 or 600))
  end
end)
