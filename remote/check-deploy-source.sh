#!/bin/bash
# Refuse a hosted image source that would let SG and EA drift apart (see remote/RELEASE.md, Deployment source rule).
# Usage, in the build clone before docker build: remote/check-deploy-source.sh <ea|sg> <commit>
set -euo pipefail
usage(){ echo "usage: remote/check-deploy-source.sh <ea|sg> <commit>" >&2; exit 2; }
[ $# -eq 2 ] || usage
target=$1
commit=$(git rev-parse --verify "$2^{commit}")
git fetch -q origin '+refs/heads/*:refs/remotes/origin/*' --tags
main=$(git rev-parse origin/main)
case "$target" in
  ea)
    git merge-base --is-ancestor "$commit" "$main" || { echo "refuse: $commit is not on origin/main; merge its PR first" >&2; exit 1; }
    tag=$(git tag --points-at "$commit" --list 'hosted-v*' | head -1)
    [ -n "$tag" ] || { echo "refuse: $commit has no hosted-v* tag; tag the release on main first" >&2; exit 1; }
    echo "ok: EA source $tag $commit" ;;
  sg)
    git merge-base --is-ancestor "$main" "$commit" || { echo "refuse: $commit does not contain origin/main $main; merge main into the branch first" >&2; exit 1; }
    [ -n "$(git branch -r --contains "$commit")" ] || { echo "refuse: $commit is not on any pushed branch" >&2; exit 1; }
    echo "ok: SG source $commit contains origin/main $main" ;;
  *) usage ;;
esac
