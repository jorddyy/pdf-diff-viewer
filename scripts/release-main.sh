#!/usr/bin/env bash
set -euo pipefail

before=${1:?Pass the main branch tip before the push}
[[ "$before" =~ ^[0-9a-f]{40}$ ]] || { echo "Expected a full commit SHA for the release base" >&2; exit 1; }
head=$(git rev-parse "${2:?Pass the main branch tip after the push}^{commit}")
temp=$(mktemp -d)
trap 'rm -rf "$temp"' EXIT
notes="$temp/notes.md"

# A push can introduce several commits. Follow main's first-parent history so
# a merge gets a release without also releasing each commit on its side branch.
git merge-base --is-ancestor "$before" "$head"
git rev-list --first-parent --reverse "$before..$head" > "$temp/commits"
while IFS= read -r commit; do
  version=$(git show "$commit:package.json" | node -p 'JSON.parse(require("node:fs").readFileSync(0)).version')
  previous=$(git show "$commit^:package.json" | node -p 'JSON.parse(require("node:fs").readFileSync(0)).version')
  tag="main-$commit"
  title="$version (main ${commit:0:7})"
  if [[ "$version" != "$previous" ]]; then
    tag="v$version"
    title="$tag"
    git show "$commit:CHANGELOG.md" | awk -v v="$version" '/^## \[/ { active = index($0, "## [" v "]") == 1; next } active' > "$notes"
    test -s "$notes" || { echo "CHANGELOG.md has no section for $tag" >&2; exit 1; }
  else
    git log -1 --format='%s%n%n%b%nCommit: `%H`' "$commit" > "$notes"
  fi

  target=(--target "$commit")
  if git show-ref --verify --quiet "refs/tags/$tag"; then
    tagged=$(git rev-parse "refs/tags/$tag^{commit}")
    [[ "$tagged" == "$commit" ]] || { echo "$tag already points to $tagged" >&2; exit 1; }
    target=(--verify-tag)
  fi
  if gh release view "$tag" --json tagName --jq .tagName >/dev/null 2>&1; then
    continue
  fi

  latest=false
  if [[ "$commit" == "$head" ]]; then
    current=$(gh api "repos/$GITHUB_REPOSITORY/git/ref/heads/main" --jq .object.sha)
    [[ "$commit" != "$current" ]] || latest=true
  fi
  gh release create "$tag" "${target[@]}" --title "$title" --notes-file "$notes" --latest="$latest"
done < "$temp/commits"
