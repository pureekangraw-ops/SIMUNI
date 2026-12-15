"""Prove that the external oracle rejects an altered data cell and answer."""
import argparse
import json
import shutil
from pathlib import Path
from tempfile import TemporaryDirectory

from oracle import inspect_rows, compare_fields, summary, validate


def rejected(label, exercise):
    try:
        exercise()
    except AssertionError as failure:
        print(f"{label}: rejected ({failure})")
    else:
        raise AssertionError(f"{label}: the corrupted artifact passed")


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("validated_run", type=Path)
    args = cli.parse_args()
    run = args.validated_run
    validate(run)
    with TemporaryDirectory(prefix="simuni-mutation-") as directory:
        copy = Path(directory) / "run"
        shutil.copytree(run, copy)
        answer_path = copy / "ground-truth.json"
        pristine_answer = answer_path.read_text()
        answer = json.loads(pristine_answer)
        answer["groundTruth"]["summary"]["emittedNetTotal"] += 1
        answer_path.write_text(json.dumps(answer))
        rejected("Forged SUMMARY answer", lambda: validate(copy))
        answer_path.write_text(pristine_answer)

        data_path = copy / "source.csv"
        pristine_csv = data_path.read_text()
        header, row, remainder = pristine_csv.split("\n", 2)
        column = header.split(",").index("line_total")
        cells = row.split(",")
        cells[column] = str(float(cells[column]) + 1)
        data_path.write_text("\n".join((header, ",".join(cells), remainder)))
        rejected("Tampered exported CSV cell", lambda: validate(copy))

    # Hold grand total constant to isolate the line arithmetic rule from aggregate checks.
    a = {"invoice_id": "0001", "transaction_date": "2026-01-01", "line_total": 10,
         "category": "Synthetic", "customer_id": "0007", "quantity": 1, "unit_price": 10,
         "tax_amount": 0, "discount_amount": 0, "status": "completed", "persona_type": "standard_customer"}
    b = {**a, "invoice_id": "1", "line_total": 20, "unit_price": 20}
    edited = [{**a, "line_total": 11}, {**b, "line_total": 19}]
    original = summary("sales", "USD", [a, b], [a, b])
    compare_fields("same total", summary("sales", "USD", edited, [a, b]), original)
    before, _ = inspect_rows("sales", [a, b])
    after, _ = inspect_rows("sales", edited)
    assert before == set()
    assert after == {(0, "line_total", "INSPECT_LINE_FORMULA_MISMATCH"),
                     (1, "line_total", "INSPECT_LINE_FORMULA_MISMATCH")}
    print("Balanced tampering: total still 30, two formula findings at rows 2 and 3; keys 0001 and 1 retained")


if __name__ == "__main__":
    main()
