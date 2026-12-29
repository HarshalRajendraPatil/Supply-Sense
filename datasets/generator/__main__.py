"""CLI entrypoint for the SupplySense synthetic dataset & document generator.

Usage (from repo root, using the ai-services venv):
    ai-services/.venv/bin/python -m datasets.generator --profile model --seed 42
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

from datasets.generator.config import get_config
from datasets.generator.generate import generate_dataset


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="datasets.generator",
        description="Generate deterministic synthetic procurement datasets and sample documents.",
    )
    parser.add_argument(
        "--profile",
        choices=["smoke", "model", "load"],
        default="model",
        help="Scale preset: smoke (fast tests), model (full ML training), load (million-row DB benchmarks).",
    )
    parser.add_argument("--seed", type=int, default=42, help="Deterministic random seed.")
    parser.add_argument("--output-dir", type=Path, default=None, help="Override synthetic CSV output dir.")
    parser.add_argument("--sample-docs-dir", type=Path, default=None, help="Override sample documents dir.")
    parser.add_argument("--evaluation-dir", type=Path, default=None, help="Override evaluation fixtures dir.")
    parser.add_argument("--load-test-dir", type=Path, default=None, help="Override load-test output dir.")
    parser.add_argument("--skip-documents", action="store_true", help="Skip rendering PDF/PNG/JPEG/CSV/XLSX samples.")
    return parser


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    config = get_config(
        args.profile,
        seed=args.seed,
        output_dir=args.output_dir,
        sample_docs_dir=args.sample_docs_dir,
        evaluation_dir=args.evaluation_dir,
        load_test_dir=args.load_test_dir,
    )
    manifest = generate_dataset(config, include_documents=not args.skip_documents)
    print(json.dumps(manifest["counts"], indent=2))
    print(f"Generated profile={config.profile} seed={config.seed} in {manifest['generation_seconds']}s")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
