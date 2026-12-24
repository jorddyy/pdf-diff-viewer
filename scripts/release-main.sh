#!/usr/bin/env bash
set -euo pipefail

before=${1:?Pass the main branch tip before the push}
[[ "$before" =~ ^[0-9a-f]{40}$ ]] || { echo "Expected a full commit SHA for the release base" >&2; exit 1; }
head=$(git rev-parse "${2:?Pass the main branch tip after the push}^{commit}")
temp=$(mktemp -d)
trap 'rm -rf "$temp"' EXIT
notes="$temp/notes.md"

# Release the commits that change the package version. A push can introduce
# several; following main's first-parent history skips those on side branches.
git merge-base --is-ancestor "$before" "$head"
git rev-list --first-parent --reverse "$before..$head" > "$temp/commits"
while IFS= read -r commit; do
  version=$(git show "$commit:package.json" | node -p 'JSON.parse(require("node:fs").readFileSync(0)).version')
  previous=$(git show "$commit^:package.json" | node -p 'JSON.parse(require("node:fs").readFileSync(0)).version')
  [[ "$version" != "$previous" ]] || continue
  tag="v$version"
  git show "$commit:CHANGELOG.md" | awk -v v="$version" '/^## \[/ { active = index($0, "## [" v "]") == 1; next } active' > "$notes"
  test -s "$notes" || { echo "CHANGELOG.md has no section for $tag" >&2; exit 1; }

  target=(--target "$commit")
  if git show-ref --verify --quiet "refs/tags/$tag"; then
    tagged=$(git rev-parse "refs/tags/$tag^{commit}")
    [[ "$tagged" == "$commit" ]] || { echo "$tag already points to $tagged" >&2; exit 1; }
    target=(--verify-tag)
  fi
  if gh release view "$tag" --json tagName --jq .tagName >/dev/null 2>&1; then
    continue
  fi

  # Commits after this one may leave the version alone, so compare versions, not commits.
  current=$(gh api -H 'Accept: application/vnd.github.raw+json' "repos/$GITHUB_REPOSITORY/contents/package.json?ref=main" | node -p 'JSON.parse(require("node:fs").readFileSync(0)).version')
  latest=false
  [[ "$version" != "$current" ]] || latest=true
  gh release create "$tag" "${target[@]}" --title "$tag" --notes-file "$notes" --latest="$latest"
done < "$temp/commits"
