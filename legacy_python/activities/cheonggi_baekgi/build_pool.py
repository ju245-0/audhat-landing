"""문항 풀 사전 생성 CLI.

  python -m activities.cheonggi_baekgi.build_pool --n 150 --seed 20261008
  python -m activities.cheonggi_baekgi.build_pool --all
  python -m activities.cheonggi_baekgi.build_pool --n 150 --review-sample   # 생성 후 수동 검수 목록 출력
"""
import argparse
import asyncio
import json

from activities.cheonggi_baekgi import config
from activities.cheonggi_baekgi.items import enumerate_pool, parse_dsl, stratified_subset
from activities.cheonggi_baekgi.manifest import load_manifest, manifest_hash, verify_manifest, write_manifest
from activities.cheonggi_baekgi.tts_build import build_pool, review_sample


def main() -> None:
    parser = argparse.ArgumentParser(description="지시키 누르기 문항 음원/manifest 사전 생성")
    group = parser.add_mutually_exclusive_group()
    group.add_argument("--all", action="store_true", help="전수 풀(1,618) 생성")
    group.add_argument("--n", type=int, default=config.BUILD_SUBSET_N, help="구성별 층화 부분집합 크기")
    parser.add_argument("--seed", type=int, default=20261008)
    parser.add_argument("--merge", action="store_true", help="기존 manifest에 합친다(이미 있는 item은 덮어씀)")
    parser.add_argument("--only-practice", action="store_true", help="연습 문항만 생성(보통 --merge와 함께)")
    parser.add_argument("--review-sample", action="store_true", help="구간 시각 수동 검수 표본 출력")
    args = parser.parse_args()

    pool = enumerate_pool()
    items = pool if args.all else stratified_subset(args.n, args.seed, pool)
    practice = [parse_dsl(d) for d in config.PRACTICE_ITEMS]  # 연습 문항은 풀과 별개로 항상 필요하다
    items = practice if args.only_practice else items + [p for p in practice if p.dsl not in {i.dsl for i in items}]
    print(f"generating {len(items)} items -> {config.AUDIO_DIR}")
    manifest = asyncio.run(
        build_pool(items, on_progress=lambda done, total: print(f"\r{done}/{total}", end="", flush=True))
    )
    print()
    if args.merge:
        existing = load_manifest()
        existing["items"].update(manifest["items"])
        existing["failures"] = manifest["failures"]
        existing["generated_at"] = manifest["generated_at"]
        existing.pop("manifest_hash", None)
        existing["manifest_hash"] = manifest_hash(existing)
        manifest = existing
    write_manifest(manifest)
    problems = verify_manifest(manifest)
    ok = sum(1 for e in manifest["items"].values() if e["timing_ok"])
    print(f"items={len(manifest['items'])} timing_ok={ok} failures={len(manifest['failures'])} "
          f"verify_problems={len(problems)} hash={manifest['manifest_hash'][:12]}")
    for dsl, error in manifest["failures"].items():
        print(f"  FAILED {dsl}: {error}")
    if args.review_sample:
        print(json.dumps(review_sample(manifest, config.BUILD_REVIEW_FRACTION, args.seed), ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
