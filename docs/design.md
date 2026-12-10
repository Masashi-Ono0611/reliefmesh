# ReliefMesh 設計書

Adaptive Disaster Relief & Programmable Aid Protocol

## 1. コンセプト

災害情報を地域メッシュ単位で分析し、支援が必要な地域・世帯を特定する。複数のドナーから集めた RLUSD を、被災者の状況や通信環境に応じた方法で、期限付き・条件付きで給付する災害救援プロトコル。

単なる寄付プラットフォームではなく、災害の状況に応じて、支援金の配分先・給付額・給付方法・給付タイミングを動的に変える金融インフラを目指す。

デモは都市型熱波を想定する。

## 2. 全体アーキテクチャ

1. Disaster Intelligence: 気象・地理情報・現地報告から地域ごとの危険度と支援ニーズを算出
2. Geographic Allocation: 危険度、対象人口、脆弱性などから地域別の支援予算を決める
3. Donor Pool: 複数ドナーの寄付を受け付け、ドナーごとの条件を保持する
4. Adaptive Distribution: 受給者の通信環境等に応じて、デジタル給付・紙の給付券を使い分ける
5. XRPL Settlement & Audit: 資格証明、RLUSD の Escrow、給付、期限切れ、返還を XRPL 上で実行・記録する

## 3. Disaster Intelligence

地域をメッシュに分割する。PoC では3つの仮想メッシュを用意する。都市部なので 10km 四方より細かいグリッドが望ましい。利用できれば Wellbian Labs の 50m メッシュ気象データ（10分更新）を使う。

データ入力:

- 気象データ: 気温、湿度、風速など（可能なら Wellbian Labs の API）
- 地理情報: 地表面温度、日射、建物・緑地等
- 現地報告: 給水不足、冷房設備の停止、避難状況など
- SNS 情報: 公開投稿や模擬投稿から地域別の支援ニーズを抽出
- インフラ情報: 停電・通信障害・冷房施設の稼働状況など

実際の X API や衛星画像の大規模解析には依存しない。利用可能な実データを1つ程度組み込み、残りは再現可能なサンプルデータで補完する。

スコアは3つに分ける:

- Hazard Score: その地域がどれほど危険な環境にあるか
- Humanitarian Need Score: 食料・水・冷房・医療などの支援ニーズの高さ
- Evidence Confidence: 入力データの量、鮮度、情報源の信頼性

Evidence Confidence は危険度・支援ニーズとは別に表示する。情報が少ない地域を「被害が少ない」と判定して支援順位を下げないことが重要。

AI は SNS や現地報告の内容を分類し、重複や矛盾を検出する。最終スコアはできるだけ再現可能なルールで算出し、算出方法を文書化する（審査で「なぜこの地域か」を問われる）。

個人の X 投稿が途絶えたことを、死亡や被災の証拠として扱わない。地域全体の通信状況や情報取得の空白を補助シグナルとして扱い、必要に応じて紙の給付ルートへ誘導する。

## 4. Geographic Allocation

寄付者は特定の個人を選ばず、災害全体のキャンペーンに寄付する。画面上は共通プールとして集計しつつ、XRPL 上ではドナー別のサブプールを維持する（資金を1つのウォレットに混ぜない）。

| ドナー | 給付条件 |
|---|---|
| Donor A: National Fund | 対象メッシュの適格世帯に基本給付 |
| Donor B: International Fund | 危険度80以上かつ脆弱世帯に追加給付 |

地域別の支援必要額は Hazard Score、Humanitarian Need Score、対象人口などから算出する。計算式はデモ用に固定し、審査時に説明できるようにする。

## 5. Adaptive Distribution

### Route A: Connected Beneficiaries（RLUSD の直接・継続給付）

スマートフォンと通信環境がある被災者には、本人のウォレットへ RLUSD を直接給付する。初回の基本給付と、その後の日次追加給付に分ける。

- Day 1: 初回の生活支援金
- Day 2: 状況を確認し、追加の支援枠を設定
- Day 3 以降: 必要性が続く場合に日次の少額給付

受給者はアプリや SNS から不足状況を報告でき、AI が分類して追加支援の判断を補助する。写真や購入履歴は任意の補助情報で、提出しないと基本給付が止まる仕組みにはしない。日次の給付枠には短い受給期限を設定し、受け取られなかった資金は期限後に返還して再配分可能にする。

### Route B: Disconnected Beneficiaries（PaperClaim）

スマートフォンや通信がない人には紙の給付券を用意する。

1. 自治体・避難所・NGO 等が模擬 ID で受給資格を確認
2. 一意の Claim ID と QR コードを持つ紙の給付券を発行
3. 被災者が認証済みの給付拠点で券を提示
4. 拠点スタッフが本人と券の有効性を確認
5. 認証済み拠点が XRPL 上の給付処理を実行
6. RLUSD は受給者用の代理管理ウォレット、または給付拠点の精算用ウォレットに送る
7. 給付拠点は現地で現金・物資等を提供し、後から精算記録を同期する

QR に Escrow の Preimage を埋め込まない。QR には Claim ID などを記録し、バックエンドが本人確認と一回限りの利用を確認した後に EscrowFinish を実行する。完全オフラインでは拠点間の二重利用を即時検出できないため、PoC はネットワーク接続された拠点で実演し、実運用では拠点ごとの発券枠、ローカルの使用済み記録、通信復旧後の照合を設ける。

### Route C: Market Disrupted Areas（ReliefProof、将来拡張）

現金で物資を買えない地域では、救援物資を調達・配送する業者に、配送開始・受領確認などの条件に応じて段階的に資金を解除する。今回の MVP では実装しない。

## 6. XRPL Settlement & Audit

- Credentials: 模擬政府 ID と被災区域データを照合し、適格な受給者に XRPL Credentials を発行。発行者は自治体・支援機関を模したアカウント、受給者側が CredentialAccept で有効化。個人情報はオンチェーンに記録しない
- RLUSD Escrow: ドナー別の資金枠から受給者宛てに個別の Escrow を作成（例: 同じ受給者に Donor A 基本 5 RLUSD + Donor B 追加 3 RLUSD）。Memo に受給者仮 ID、メッシュ ID、ドナー ID、プログラム ID、ルールのバージョンを入れる
- 条件付き解除: Credential が存在するだけでは Escrow は解除されない。Authorization Service が Credential の有効性・地域・ドナー固有条件を確認し、満たした場合だけ Fulfillment を使って EscrowFinish する。AI に秘密鍵を持たせない
- 期限切れと返還: EscrowCreate 時に CancelAfter を設定し、期限後に Keeper が EscrowCancel を実行して元のドナーに戻す

XRPL を使う理由: TokenEscrow で各ドナーの RLUSD 給付枠を個別にロックし、暗号学的条件を満たした場合だけ受給者へ解放し、期限後に元の資金提供者へ返還できる。この拘束・解放・返還の状態を、複数の支援主体が共通の公開レジャーで検証できる。

## 7. MVP（2日間）

必須:

1. 3つの仮想メッシュを持つ災害ダッシュボード
2. 気象・地域データと模擬現地報告から危険度・支援ニーズを算出
3. 2つのドナーアカウントと異なる給付条件
4. 模擬 ID の照合と XRPL Credentials の発行・受諾
5. 同一受給者に対する2つの RLUSD Escrow
6. 条件成立後の EscrowFinish
7. 未受領 Escrow の期限切れと EscrowCancel
8. 紙の Claim ID・QR コード発行と給付拠点での照合

実装しない: 衛星画像の独自 AI 解析、X 全件取得や SNS アカウント監視、AI による死亡・生存判定、AI への秘密鍵の受け渡し、本格的なオフライン決済ネットワーク、物資供給業者への成果連動型給付の完全実装、独自トークンや新規チェーン。

## 8. 最初の技術検証（P0）

Testnet RLUSD を TokenEscrow に入れられるかの確認。完了済み（README の「P0 verification」）。発行者は `allowTrustLineLocking=true`、Create/Finish/Cancel とも Testnet で成功。RLUSD は faucet ではなく Testnet の XRP/RLUSD AMM で入手する（`scripts/acquire-rlusd.mjs`）。

## 9. デモ構成（3〜5分）

| 時間 | 内容 |
|---|---|
| 0:00-0:40 | Disaster Intelligence: 熱波発生。メッシュ別の危険度・支援ニーズと信頼度を表示 |
| 0:40-1:20 | Donor Pool: 2ドナーが条件付きで RLUSD を拠出、キャンペーン画面に集計 |
| 1:20-2:10 | Verified Eligibility & Digital Aid: 受給者 A に Credential、Donor A/B の2つの Escrow を作成し解除 |
| 2:10-3:00 | PaperClaim: スマホのない受給者 B に紙の QR 券、拠点が照合して代理受給 |
| 3:00-4:00 | Daily Aid & Reassessment: 翌日の報告で追加の少額給付枠。報告できない人を対象外にしない |
| 4:00-5:00 | Expiry & Reversion: 未受領 Escrow の期限切れ、EscrowCancel で元のドナーへ戻ったことを Explorer で確認 |

## 10. 優先順位

- P0: XRPL の資金フロー（Trust Line、TokenEscrow、Finish、Cancel）— 完了
- P1: 4要件（資格確認、条件付き給付、複数ドナー、期限切れ・返還）
- P2: メッシュ別スコア、AI による報告分類、紙の給付券
- P3: ドナー別の資金追跡、受給者別の給付履歴、期限カウントダウン、Explorer リンク

デプロイは Docker 等で再現可能にし、README、起動手順、使用データ、前提条件、脅威モデルを用意する。

## 11. 伝えたいこと

AI は情報の整理と判断補助を担当し、自治体・支援機関は資格を証明し、XRPL は資金のロック・解放・返還と監査可能性を担う。災害の状況に合わせて支援の方法そのものが変化する、期限付きの適応型災害救援プロトコル。
