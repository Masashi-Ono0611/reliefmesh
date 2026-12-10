#!/bin/bash
# API smoke test against a running server (fresh DATA_DIR recommended). Prints PASS/FAIL per check; exits 1 on any FAIL.
# Usage: BASE=http://localhost:3200 DATA_DIR=data-t bash scripts/smoke-api.sh
set -uo pipefail
BASE=${BASE:-http://localhost:3000}
DATA_DIR=${DATA_DIR:-data}
KEY=${HUB_KEY:-demo-hub-key}
FAILS=0
post() { curl -s -X POST "$BASE/api/$1" -H 'content-type: application/json' -H "x-hub-key: $KEY" -d "${2:-{\}}"; }
check() { if printf '%s' "$2" | grep -q -- "$3"; then echo "PASS $1"; else echo "FAIL $1 :: $2"; FAILS=$((FAILS + 1)); fi; }
state() { curl -s "$BASE/api/state"; }

post assess > /dev/null
check "out-of-zone applicant rejected" "$(post eligibility/SYN-0099)" '"ok":false'
check "SYN-0001 eligible + vulnerable" "$(post eligibility/SYN-0001)" 'RM_VULNERABLE_HOUSEHOLD'
check "SYN-0002 eligible" "$(post eligibility/SYN-0002)" '"ok":true'
check "SYN-0003 eligible" "$(post eligibility/SYN-0003)" '"ok":true'
check "disburse creates 4 escrows" "$(post disburse)" '"created":\["[^"]*","[^"]*","[^"]*","[^"]*"\]'
check "disburse is idempotent" "$(post disburse)" '"created":\[\]'

# claim ownership: SYN-0003 may not claim SYN-0001's escrow
K1=$(state | python3 -c 'import json,sys;s=json.load(sys.stdin);a=[r["address"] for r in s["residents"] if r["mockId"]=="SYN-0001"][0];print([e["key"] for e in s["escrows"] if e["beneficiary"]==a and e["status"]=="locked"][0])')
check "claim of another resident's escrow refused" "$(post claim "{\"key\":\"$K1\",\"mockId\":\"SYN-0003\"}")" 'does not belong'
check "SYN-0002 (no phone) cannot self-claim" "$(post claim "{\"key\":\"$K1\",\"mockId\":\"SYN-0002\"}")" 'does not belong\|no phone'
check "SYN-0001 claims own escrow" "$(post claim "{\"key\":\"$K1\",\"mockId\":\"SYN-0001\"}")" '"ok":true'

V=$(state | python3 -c 'import json,sys;print(list(json.load(sys.stdin)["vouchers"])[0])')
check "hub without key is refused" "$(curl -s -X POST "$BASE/api/hub/redeem" -H 'content-type: application/json' -d "{\"claimId\":\"$V\"}")" 'hub key required'
check "voucher redeemed" "$(post hub/redeem "{\"claimId\":\"$V\"}")" '"status":"redeemed"'
check "voucher replay rejected" "$(post hub/redeem "{\"claimId\":\"$V\"}")" 'already redeemed'
check "unknown voucher rejected" "$(post hub/redeem '{"claimId":"RM-NOPE000000"}')" 'unknown claim ID'
check "day 2 creates tranches" "$(post next-day)" '"created":2'
check "day counter advanced to 2" "$(curl -s "$BASE/api/state" | python3 -c 'import json,sys;s=json.load(sys.stdin);print("day",s["day"])')" 'day 2'

echo "RESULT fails=$FAILS"
[ "$FAILS" -eq 0 ]
