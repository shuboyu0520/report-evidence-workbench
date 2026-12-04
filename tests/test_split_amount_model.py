"""Compare the device and API allocators with an exhaustive integer reference model."""
import json
import os
import random
import subprocess
import sys
import unittest
from collections import Counter
from copy import deepcopy
from fractions import Fraction
from itertools import combinations
from pathlib import Path

from fastapi import HTTPException

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from app.studio_splits import DraftFields, split_quote  # noqa: E402 - supports direct execution from tests/

SEED = 20261204
IDS = [3, 8, 19, 23, 60, 77]
UNITS = ["CNY", "AUD", "USD"]
ROSTER = [{"id": uid, "name": f"成员{uid}", "active": uid != 77, "version": 1} for uid in IDS]
MODES = ("equal", "exact", "ratio", "percentage", "items")
WHEN = "2026-12-04T00:00:00.000Z"


def money(cents):
    magnitude = abs(cents)
    return ("-" if cents < 0 else "") + f"{magnitude // 100}.{magnitude % 100:02}"


def minor(text):
    value = Fraction(text) * 100
    assert value.denominator == 1
    return value.numerator


def apportion(total, weights):
    """Among all floor/ceiling vectors summing to total, minimize squared quota error.

    For equal error, award the cent to the smaller member number. No production
    allocator, sorting by remainders or binary floating-point amounts are used.
    """
    ids = sorted(weights)
    denominator = sum(weights.values())
    targets = [abs(total) * weights[k] for k in ids]
    floor = [x // denominator for x in targets]
    choices = [i for i, x in enumerate(targets) if x % denominator]
    need = abs(total) - sum(floor)
    best = None
    for increments in combinations(choices, need):
        vector = [base + (i in increments) for i, base in enumerate(floor)]
        key = (sum((v * denominator - t) ** 2 for v, t in zip(vector, targets)), tuple(-v for v in vector))
        if best is None or key < best[0]:
            best = (key, vector)
    return {"cents": total, "shares": [
        {"id": k, "cents": (-v if total < 0 else v)} for k, v in zip(ids, best[1])
    ]}


def expected_quote(b):
    ids, total = b["people"], minor(b["amount"])
    if not 1 <= total <= 9_999_999_999:
        return None
    mode = b.get("split_mode", "equal")
    lines = []
    if mode == "items":
        weights = Counter()
        for row in b["items"]:
            allocation = apportion(minor(row["amount"]), dict.fromkeys(row["people"], 1))
            lines.append(allocation)
            for share in allocation["shares"]:
                weights[share["id"]] += share["cents"]
        if set(weights) != set(ids) or sum(weights.values()) != total or min(weights.values()) < 0:
            return None
    elif mode == "equal":
        weights = dict.fromkeys(ids, 1)
    else:
        converter = int if mode == "ratio" else minor
        weights = {int(k): converter(v) for k, v in b["split_values"].items()}
        if mode == "exact" and sum(weights.values()) != total:
            return None
        if mode == "percentage" and sum(weights.values()) != 10000:
            return None
    result = apportion(total, weights)
    if lines:
        result["itemShares"] = lines
    if b.get("fx"):
        fx = b["fx"]
        exact = total * Fraction(fx["rate"])
        whole, remainder = divmod(exact.numerator, exact.denominator)
        target = whole + int(2 * remainder >= exact.denominator)
        if target < 1 or target > 9_999_999_999:
            return None
        result["settlement"] = {"currency": fx["currency"], **apportion(target, weights)}
    return result


def partition(rng, total, count):
    cuts = [0, *sorted(rng.randrange(total + 1) for _ in range(count - 1)), total]
    return [b-a for a, b in zip(cuts, cuts[1:])]


def make_bill(rng, n, cents, mode):
    people = rng.sample(IDS, n)
    b = {"description": "合成费用", "amount": money(cents), "currency": rng.choice(UNITS),
         "payer": rng.choice(IDS), "people": people, "split_mode": mode, "split_values": {}}
    if mode in ("exact", "percentage"):
        weights = partition(rng, 10000 if mode == "percentage" else cents, n)
        b["split_values"] = {str(k): money(v) for k, v in zip(people, weights)}
    elif mode == "ratio":
        b["split_values"] = {str(k): str(rng.choice([1, 2, 3, 7, 999999])) for k in people}
    elif mode == "items":
        rebate = min(9_999_999_999 - cents, rng.randint(0, 5))
        side = rng.choice(people)
        # Include a free item and an uneven discount, sometimes assigned to a single diner.
        b["items"] = [{"description": "主项", "amount": money(cents+rebate), "people": people[::-1]},
                      {"description": "优惠", "amount": money(-rebate), "people": rng.choice([people, [side]])},
                      {"description": "赠项", "amount": "0.00", "people": [side]}]
    return b


def portfolio(records, payments):
    result = {unit: {"total": 0, "balances": {str(k): 0 for k in IDS}} for unit in UNITS}
    for record in records:
        if record.get("statusHistory") and record["statusHistory"][-1]["action"] == "void":
            continue
        original = expected_quote(record)
        a = original.get("settlement", original)
        ledger = result[record.get("fx", {}).get("currency", record["currency"])]
        ledger["total"] += a["cents"]
        ledger["balances"][str(record["payer"])] += a["cents"]
        for share in a["shares"]:
            ledger["balances"][str(share["id"])] -= share["cents"]
    for p in payments:
        if p.get("voidedAt"):
            continue
        net = result[p["currency"]]["balances"]
        net[str(p["from"])] += p["cents"]
        net[str(p["to"])] -= p["cents"]
    return result


def clear_balances(records, paid):
    result = deepcopy(paid)
    # Independently discharge the largest outstanding obligation first.
    for unit, ledger in portfolio(records, paid).items():
        net = ledger["balances"].copy()
        while any(net.values()):
            debtor, creditor = min(net, key=net.get), max(net, key=net.get)
            value = min(-net[debtor], net[creditor])
            assert value > 0
            result.append({"id": f"p{len(result)}", "currency": unit, "from": int(debtor),
                           "to": int(creditor), "cents": value, "created": WHEN})
            net[debtor] += value
            net[creditor] -= value
    return result


def node(payload, url=None):
    cmd = ["node", str(ROOT / "tests" / "split_amount_probe.cjs")]
    if url:
        cmd.append(url)
    run = subprocess.run(cmd, input=json.dumps(payload), encoding="utf-8", capture_output=True, check=False)
    if run.returncode:
        raise RuntimeError(run.stderr)
    return json.loads(run.stdout)


class SplitAmountModel(unittest.TestCase):
    def test_allocations_and_states(self):
        rng = random.Random(SEED)
        bills = []
        for n in range(2, 7):
            for total in [*range(1, 65), 101, 9999999998, 9999999999]:
                for mode in MODES:
                    bill = make_bill(rng, n, total, mode)
                    bills.append(bill)
                    fx = {"currency": next(u for u in UNITS if u != bill["currency"]),
                          "source": "manual", "rate": rng.choice(["0.00000001", "0.49999999", "0.5",
                          "0.50000001", "1.25000000", "3.14159265", "999999.99999999"])}
                    bills.append({**bill, "fx": fx})
        # Reverse the selected people while retaining their identified shares.
        permutation = {**bills[14], "people": bills[14]["people"][::-1]}
        bills.append(permutation)
        # An excessive discount charged to a single guest, and inconsistent exact/percentage inputs.
        bills.extend([
            {**bills[0], "amount": "0.01", "split_mode":"items", "items":[
                {"description":"买入", "amount":"0.03", "people":[3]},
                {"description":"优惠", "amount":"-0.02", "people":[8]}], "people":[3,8]},
            {**bills[0], "split_mode":"exact", "people":[3,8], "split_values":{"3":"0.01","8":"0.01"}},
            {**bills[0], "split_mode":"percentage", "people":[3,8], "split_values":{"3":"50","8":"49.99"}},
        ])
        # Explicit 0/100% and one-cent half-up conversion on either side of the rounding boundary.
        tie_index = len(bills) - 4
        base = {**bills[0], "split_mode":"percentage", "amount":"0.01", "currency":"CNY",
                "people":[3,8], "split_values":{"3":"0","8":"100"}}
        for rate in ("0.49999999","0.50000000","0.50000001"):
            bills.append({**base,"fx":{"currency":"AUD","rate":rate,"source":"manual"}})
        states = []
        for i in range(16):
            records = []
            for j,mode in enumerate(MODES):
                b = make_bill(rng, 2+j%5, 2222+13*i+j, mode)
                if j%2:
                    b["fx"] = {"rate":"1.71428571","source":"manual","currency":next(u for u in UNITS if u!=b["currency"])}
                records.append({**b, "id":f"bill-{j}","version":1,"created":WHEN})
            full = clear_balances(records, [])
            partial = [{**full[0],"cents":max(1, full[0]["cents"]//2)}]
            revised = deepcopy(records)
            revised[0].update(amount="0.01", version=2)
            revised[0]["currency"] = next(u for u in UNITS if u!=records[0]["currency"])
            phases = [(records,[]),(records,partial),(records,full),(records,[{**full[0],"voidedAt":WHEN},*full[1:]]),(revised,full)]
            for rows, payments in phases:
                states.append({"members":ROSTER,"records":rows,"repayments":payments})
        payload = {"roster":ROSTER, "bills":bills, "states":states}
        got = node(payload)
        for i,(b,device) in enumerate(zip(bills,got["quotes"],strict=True)):
            oracle = expected_quote(b)
            try:
                api = split_quote(DraftFields(**b),dict.fromkeys(IDS))
            except HTTPException:
                api = None
            self.assertEqual(device, oracle, f"device case {i} {b}")
            self.assertEqual(api, oracle, f"server case {i} {b}")
            if oracle:
                allocations = [device, *device.get("itemShares", [])]
                if device.get("settlement"):
                    allocations.append(device["settlement"])
                for allocation in allocations:
                    self.assertEqual(sum(s["cents"] for s in allocation["shares"]), allocation["cents"])
        self.assertEqual(got["quotes"][14],got["quotes"][tie_index])
        for i,(s,actual) in enumerate(zip(states,got["states"],strict=True)):
            expected = portfolio(s["records"],s["repayments"])
            for unit,ledger in expected.items():
                result=actual[unit]
                self.assertEqual(result["balances"],ledger["balances"],(i,unit))
                self.assertEqual(result["total"],ledger["total"],(i,unit))
                net=ledger["balances"].copy()
                self.assertEqual(sum(net.values()),0)
                if i%5==2:
                    self.assertFalse(any(net.values()))
                for t in result["transfers"]:
                    src,dst=str(t["from"]),str(t["to"])
                    self.assertTrue(0<t["cents"]<=min(-net[src],net[dst]))
                    net[src]+=t["cents"]
                    net[dst]-=t["cents"]
                self.assertFalse(any(net.values()))
        accepted=sum(q is not None for q in got["quotes"])
        print(f"seed={SEED}, dual-engine quote cases={len(bills)}, accepted={accepted}, "
              f"rejected={len(bills)-accepted}, states={len(states)}, currencies per state=3")

    def test_equal_balance_order(self):
        rows=[{"description":"一分钱", "currency":"CNY","amount":"0.01","payer":pay,"people":[owe]} for pay,owe in [(3,19),(8,23)]]
        reordered=[ROSTER[1],ROSTER[0],*ROSTER[2:]]
        result=node({"roster":ROSTER,"bills":[],"states":[{"members":r,"records":rows,"repayments":[]} for r in [ROSTER,reordered]]})["states"]
        self.assertEqual(result[0]["CNY"]["transfers"],[{"from":19,"to":3,"cents":1},{"from":23,"to":8,"cents":1}])
        self.assertEqual(result[0],result[1])

    @unittest.skipUnless(os.environ.get("SPLIT_MODEL_BROWSER_URL"), "set SPLIT_MODEL_BROWSER_URL for real file round trips")
    def test_browser_restore(self):
        records=[{"description":"老费用","amount":"10.01","currency":"CNY","payer":8,"people":[19,77,3],"id":"legacy"}]
        paid=clear_balances(records,[])
        revised=deepcopy(records)
        revised[0].update(amount="2.02",currency="USD",version=2)
        fixtures=[]
        voids=deepcopy(records)
        voids[0].update(version=2,statusHistory=[{"action":"void","version":2,"at":WHEN}])
        for label,rows,payments in [("v1-old-fields",records,[]),("v2-settled",records,paid),
                                    ("v2-edited-void",revised,[{**paid[0],"voidedAt":WHEN},*paid[1:]]),
                                    ("v3-expense-void-paid",voids,paid)]:
            version=3 if rows[0].get("statusHistory") else 2 if payments else 1
            backup={"format":"splitagent-device-ledger","version":version,"exportedAt":WHEN,
                    "members":ROSTER[::-1],"entries":rows,"saved":{"version":0,"draft":None}}
            if payments:
                backup["repayments"]=payments
            expected = portfolio(rows,payments)
            balance_text = {unit:{uid:("已结清" if cents == 0 else ("应收 " if cents>0 else "应付 ") + money(abs(cents)))
                for uid,cents in ledger["balances"].items()} for unit,ledger in expected.items()}
            fixtures.append({"label":label,"backup":backup,"expected":expected,"balanceText":balance_text,
                             "totalText":{u:money(v["total"]) for u,v in expected.items()}})
        self.assertEqual(len(node({"fixtures":fixtures},os.environ["SPLIT_MODEL_BROWSER_URL"])["browserFixtures"]),4)


if __name__ == "__main__":
    unittest.main(verbosity=2)
