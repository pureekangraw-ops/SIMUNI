"""Black-box checks of SIMUNI's exports using csv, JSON, Decimal and openpyxl.

No JavaScript engine code, fingerprints, injection rules or generated answers are
needed to calculate the expected results. The manifest is checked separately.
"""
import argparse
import csv
import hashlib
import json
import re
from collections import Counter, defaultdict
from decimal import Decimal, ROUND_HALF_UP
from itertools import zip_longest
from pathlib import Path

from openpyxl import load_workbook

DOMAINS = {
    "sales": ("invoice_id", "transaction_date", "line_total", "category", "customer_id",
              ("quantity", "unit_price", "discount_amount", "tax_amount")),
    "accounting": ("entry_id", "posting_date", "net_amount", "account_name", "account_code", ("credit", "debit")),
    "inventory": ("ledger_id", "counted_date", "stock_value", "warehouse_code", "sku", ("closing_qty", "unit_cost")),
    "customers": ("transaction_id", "transaction_date", "net_amount", "segment", "customer_id",
                  ("quantity", "unit_amount", "fee_amount")),
}


def load_json(path):
    with path.open(encoding="utf-8") as stream:
        return json.load(stream, parse_float=Decimal)


def is_numeric(value):
    return type(value) in (int, Decimal)


def money(value):
    return Decimal(value).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def is_refund(row):
    return (row.get("status") in ("refunded", "returned_to_vendor")
            or row.get("entry_type") == "refund_credit_memo" or row.get("transaction_type") == "refund")


def line_amount(domain, values, row):
    if domain == "sales":
        qty, price, discount, tax = values
        return qty * price - discount + tax
    if domain == "accounting":
        credit, debit = values
        return credit - debit
    if domain == "inventory":
        qty, cost = values
        return qty * cost
    qty, unit, fee = values
    return (qty * unit - fee) * (-1 if row["transaction_type"] == "refund" else 1)


def inspect_rows(domain, rows):
    key, date, amount, category, required, inputs = DOMAINS[domain]
    ids = set()
    findings = set()
    quarantined = set()
    quarantine_rules = {
        "MANAGE_DUPLICATE_ID_DETECTION", "MANAGE_MISSING_REQUIRED_FIELD",
        "MANAGE_DATE_FORMAT_NORMALIZATION", "INSPECT_NUMERIC_TYPE_VIOLATION", "INSPECT_LINE_FORMULA_MISMATCH",
    }
    for index, row in enumerate(rows):
        checks = []
        identity = row[key]
        if identity not in (None, ""):
            if identity in ids:
                checks.append((key, "MANAGE_DUPLICATE_ID_DETECTION"))
            ids.add(identity)
        checks.extend((col, "MANAGE_MISSING_REQUIRED_FIELD")
                      for col in (key, date, required, amount) if row[col] in (None, ""))
        if row[date] not in (None, ""):
            iso = re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", row[date])
            if iso is None:
                checks.append((date, "MANAGE_DATE_FORMAT_NORMALIZATION"))
            elif row[date] > "2030-01-01":
                checks.append((date, "INSPECT_TEMPORAL_OUTLIER"))
        for col in (*inputs, amount):
            val = row[col]
            if val not in (None, "") and not is_numeric(val):
                checks.append((col, "INSPECT_NUMERIC_TYPE_VIOLATION"))
        values = [row[col] for col in inputs]
        if all(is_numeric(val) for val in [*values, row[amount]]):
            if line_amount(domain, values, row) != row[amount]:
                checks.append((amount, "INSPECT_LINE_FORMULA_MISMATCH"))
        for col in {"unit_price", "unit_cost", "unit_amount", amount} & row.keys():
            val = row[col]
            if is_numeric(val) and val != money(val):
                checks.append((col, "INSPECT_HIGH_PRECISION_DECIMAL"))
        if is_refund(row):
            checks.append(("status" if domain == "inventory" else amount, "SUMMARY_REFUND_TRACKING"))
        val = row[category]
        if isinstance(val, str) and (val.strip() != val or "\u00a0" in val):
            checks.append((category, "MANAGE_WHITESPACE_HYGIENE"))
        if is_numeric(row[amount]) and row[amount] == 0:
            checks.append((amount, "INSPECT_ZERO_VALUE_RECORD"))
        for col, rule in checks:
            findings.add((index, col, rule))
            if rule in quarantine_rules:
                quarantined.add(index)
    counts = defaultdict(set)
    for index, _, rule in findings:
        counts[rule].add(index)
    return findings, {
        "rawRowCount": len(rows), "uniqueRecordIdCount": len(ids),
        "duplicateRowCount": len(counts["MANAGE_DUPLICATE_ID_DETECTION"]),
        "rowsWithMissingRequiredFields": len(counts["MANAGE_MISSING_REQUIRED_FIELD"]),
        "rowsWithNonIsoDates": len(counts["MANAGE_DATE_FORMAT_NORMALIZATION"]),
        "rowsWithTypeViolations": len(counts["INSPECT_NUMERIC_TYPE_VIOLATION"]),
        "cleanValidRowCount": len(rows) - len(quarantined),
        "quarantineRowIndices": sorted(quarantined),
    }


def summary(domain, currency, rows, clean):
    _, _, amount, category, *_ = DOMAINS[domain]
    values = [row[amount] for row in rows if is_numeric(row[amount])]
    reference = [row[amount] for row in clean if is_numeric(row[amount])]
    refunds = [row[amount] for row in rows if is_refund(row)]
    total_column = lambda col: sum(row[col] for row in rows if is_numeric(row[col]))
    answer = {
        "currency": currency, "cleanReferenceGrossTotal": money(sum(v for v in reference if v > 0)),
        "cleanReferenceNetTotal": money(sum(reference)), "emittedGrossTotal": money(sum(v for v in values if v > 0)),
        "emittedNetTotal": money(sum(values)), "emittedDiscountTotal": money(total_column("discount_amount") if domain == "sales" else 0),
        "emittedTaxTotal": money(total_column("tax_amount") if domain == "sales" else 0),
        "refundCount": len(refunds), "refundTotal": money(sum(abs(v) for v in refunds if is_numeric(v))),
        "invalidNumericRowCount": len(rows) - len(values),
        "netVarianceFromCleanReference": money(sum(values) - sum(reference)),
    }
    if domain == "accounting":
        debit, credit = total_column("debit"), total_column("credit")
        answer.update(accountingDebitTotal=money(debit), accountingCreditTotal=money(credit),
                      accountingImbalance=money(credit - debit))
    for grouping, field in ((category, "byCategoryOrAccount"), ("persona_type", "byPersona")):
        grouped = defaultdict(list)
        for row in rows:
            label = row[grouping]
            if grouping == category:
                label = (label or "").strip() or "Unknown"
            grouped[label or "unknown"].append(row[amount])
        answer[field] = [
            {"key": label, "recordCount": len(group), "grossTotal": money(sum(v for v in group if is_numeric(v) and v > 0)),
             "netTotal": money(sum(v for v in group if is_numeric(v)))}
            for label, group in sorted(grouped.items(), key=lambda pair: -len(pair[1]))
        ]
    return answer


def compare(domain, clean, comparison, clean_columns, comparison_columns):
    identifier, _, amount, *_ = DOMAINS[domain]
    a = {row[identifier]: (i, row) for i, row in enumerate(clean, 2)}
    b = {row[identifier]: (i, row) for i, row in enumerate(comparison, 2)}
    assert len(a) == len(clean) and len(b) == len(comparison)
    common = a.keys() & b.keys()
    missing, added = a.keys() - b.keys(), b.keys() - a.keys()
    changed = {key for key in common if a[key][1] != b[key][1]}
    deltas = Counter(b[key][1][amount] - a[key][1][amount] for key in changed)
    pairs = sum(min(count, deltas[-delta]) for delta, count in deltas.items() if delta > 0)
    ordered = [a[key][0] for key in b if key in common]
    tot_a = sum(row[amount] for row in clean)
    tot_b = sum(row[amount] for row in comparison)
    return a, b, {
        "enabled": True, "sourceBasis": "clean_reference", "sourceRowCount": len(clean),
        "comparisonRowCount": len(comparison), "rowsReordered": ordered != sorted(ordered),
        "columnsSwapped": clean_columns != comparison_columns, "matchedByRecordId": len(common),
        "missingInComparisonCount": len(missing), "addedInComparisonCount": len(added),
        "valueMismatchCount": len(changed), "ambiguousKeyCount": 0, "totalDiffCount": len(missing | added | changed),
        "sourceGrandTotalCents": int(money(tot_a) * 100), "comparisonGrandTotalCents": int(money(tot_b) * 100),
        "grandTotalDeltaCents": int(money(tot_b - tot_a) * 100), "balancedTotalTrapCount": pairs,
        "balancedTotalTrapDetected": pairs > 0 and sum(delta * count for delta, count in deltas.items()) == 0,
    }


def workbook_value(value):
    return Decimal(str(value)) if type(value) is float else value


def csv_value(value):
    if value is None:
        return ""
    if type(value) is bool:
        return "true" if value else "false"
    return str(value)


def read_table(directory, name, sheet):
    table = load_json(directory / (name + ".json"))
    columns, rows = table["columns"], table["rows"]
    assert table["rowCount"] == len(rows)
    with (directory / (name + ".csv")).open(encoding="utf-8", newline="") as stream:
        csv_rows = csv.reader(stream)
        sheet_rows = sheet.values
        assert next(csv_rows) == columns
        assert list(next(sheet_rows)) == columns
        for index, (row, csv_row, sheet_row) in enumerate(zip_longest(rows, csv_rows, sheet_rows), 2):
            assert row is not None and csv_row is not None and sheet_row is not None, (name, index, "row count")
            for column, text, xlsx_value in zip(columns, csv_row, sheet_row, strict=True):
                value = row[column]
                assert text == csv_value(value), (name, index, column, "CSV value")
                actual = workbook_value(xlsx_value)
                same_type = (is_numeric(actual) and is_numeric(value)) or type(actual) is type(value)
                assert same_type and actual == value, (name, index, column, "XLSX type/value", actual, value)
    return columns, rows


def compare_fields(name, actual, expected):
    for field, value in expected.items():
        assert actual.get(field) == value, (name, field, actual.get(field), value)


def validate(directory):
    answer = load_json(directory / "ground-truth.json")
    truth = answer["groundTruth"]
    spec = answer["scenarioSpecification"]
    domain = spec["domain"]
    book = load_workbook(directory / "bundle.xlsx", read_only=True)
    try:
        cols, rows = read_table(directory, "source", book["Source_Data"])
        cmp_cols, other = read_table(directory, "comparison", book["Comparison_Data"])
        clean_cols, clean = read_table(directory, "clean-reference", book["Clean_Reference"])
        assert cols == clean_cols
        expected, expected_manage = inspect_rows(domain, rows)
        clean_findings, _ = inspect_rows(domain, clean)
        formula_faults_in_clean = [item for item in clean_findings if item[2] == "INSPECT_LINE_FORMULA_MISMATCH"]
        assert not formula_faults_in_clean, ("invalid clean baseline", formula_faults_in_clean[:5])
        inspected = truth["inspect"]
        observed = {(item["rowIndex"], item["column"], item["rule"]) for item in inspected["findings"]}
        assert len(observed) == len(inspected["findings"])
        fp, fn = observed - expected, expected - observed
        assert not fp and not fn, ("scanner confusion", len(fp), len(fn), sorted(fp)[:4], sorted(fn)[:4])
        key, _, amount, *_ = DOMAINS[domain]
        for finding in inspected["findings"]:
            assert finding["sheetRow"] == finding["rowIndex"] + 2
            assert cols[finding["sheetColumn"] - 1] == finding["column"]
            assert rows[finding["rowIndex"]][key] == finding["recordId"]
        compare_fields("MANAGE", truth["manage"], {
            **expected_manage, "canonicalColumns": cols, "sourceColumns": cols, "comparisonColumns": cmp_cols,
            "columnPermutationMap": {col: i for i, col in enumerate(cmp_cols)},
        })
        compare_fields("SUMMARY", truth["summary"], summary(domain, spec["currency"], rows, clean))
        a, b, expected_compare = compare(domain, clean, other, clean_cols, cmp_cols)
        compare_fields("COMPARE", truth["compare"], expected_compare)
        for diff in truth["compare"]["diffSample"]:
            identity = diff["recordId"]
            if diff["status"] == "missing_in_comparison":
                assert identity not in b and diff["sourceSheetRow"] == a[identity][0]
            elif diff["status"] == "added_in_comparison":
                assert identity not in a and diff["comparisonSheetRow"] == b[identity][0]
            else:
                col = diff["column"]
                assert diff["sourceSheetRow"] == a[identity][0] and diff["comparisonSheetRow"] == b[identity][0]
                assert cmp_cols[diff["comparisonSheetColumn"] - 1] == col
                assert diff["sourceValue"] == a[identity][1][col] != b[identity][1][col] == diff["comparisonValue"]
        anomaly_rows = list(book["GT_INSPECT_ANOMALIES"].values)
        assert len(anomaly_rows) - 1 == len(inspected["anomalies"])
        source_count = 0
        for anomaly, sheet_row in zip(inspected["anomalies"], anomaly_rows[1:], strict=True):
            assert sheet_row[0] == anomaly["id"]
            if anomaly["recordId"] == "FILE_LEVEL":
                assert anomaly["rowIndex"] == -1 and "sheetRow" not in anomaly
                continue
            source = anomaly["dataset"] == "source"
            columns, table = (cols, rows) if source else (cmp_cols, other)
            sheet_number, sheet_column = anomaly["sheetRow"], anomaly["sheetColumn"]
            column, index = anomaly["column"], anomaly["rowIndex"]
            assert sheet_number == index + 2 == sheet_row[5]
            assert columns[sheet_column - 1] == column and sheet_column == sheet_row[6]
            assert table[index][column] == anomaly["mutatedValue"]
            assert table[index][key] == anomaly["recordId"]
            if source:
                source_count += 1
                assert (index, column, anomaly["expectedDetectionRule"]) in expected
                assert clean[index][column] == anomaly["originalValue"], ("manifest original", anomaly)
            else:
                initial = a[anomaly["recordId"]][1][amount]
                other_key = anomaly["pairRecordId"]
                assert anomaly["originalValue"] == initial
                assert anomaly["pairSheetRow"] == b[other_key][0]
                assert table[index][amount] - initial == a[other_key][1][amount] - b[other_key][1][amount]
        compare_fields("INSPECT", inspected, {
            "totalInjectedAnomalies": len(inspected["anomalies"]),
            "independentScannerDetectedCount": source_count,
            "independentRecallRate": 1, "verificationPassed": True,
        })
        for field, by in (("byType", "type"), ("bySeverity", "severity")):
            counts = Counter(item[by] for item in inspected["anomalies"])
            assert counts == Counter(inspected[field])
        for label, value in book["GT_SUMMARY"].values:
            field = {
                "Emitted Net Total": "emittedNetTotal", "Emitted Gross Total": "emittedGrossTotal",
                "Refund Record Count": "refundCount", "Refund Value Total": "refundTotal",
                "Invalid Numeric Rows": "invalidNumericRowCount",
            }.get(label)
            if field:
                assert workbook_value(value) == truth["summary"][field]
    finally:
        book.close()
    return {"run": directory.name, "domain": domain, "rows": len(rows), "comparisonRows": len(other),
            "cleanRows": len(clean), "cellsCheckedPerFormat": len(cols) * (len(rows) + len(other) + len(clean)),
            "truePositive": len(observed & expected), "falsePositive": len(fp), "falseNegative": len(fn),
            "sourceManifestMatches": source_count, "comparisonDiffs": expected_compare["totalDiffCount"],
            "balancedPairs": expected_compare["balancedTotalTrapCount"]}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directories", type=Path, nargs="+")
    args = parser.parse_args()
    for path in args.directories:
        result = validate(path)
        metrics = load_json(path / "metrics.json")
        for name, expected in metrics["sha256"].items():
            with (path / name).open("rb") as stream:
                assert hashlib.file_digest(stream, "sha256").hexdigest() == expected, name
        print(json.dumps(result), flush=True)


if __name__ == "__main__":
    main()
