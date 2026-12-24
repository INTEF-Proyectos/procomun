#!/usr/bin/env bash
# Adds the version tag to the images ci.yml tested for this commit
# (sha-<commit>). Called by release.yml.
#
# Both images are checked before writing anything. A version counts as "not
# published" only if the registry says so (404 MANIFEST_UNKNOWN): any other
# failed lookup stops the release, so a published version is never moved.
set -euo pipefail

registry=ghcr.io
repository="$(tr '[:upper:]' '[:lower:]' <<<"$GITHUB_REPOSITORY")"
images=("$repository" "$repository-thumbnailer")
version="${GITHUB_REF_NAME#v}"
body="$(mktemp)"
trap 'rm -f "$body"' EXIT

fail() {
  echo "::error::$*" >&2
  exit 1
}

# Sets `status`, `digest` and the $body file from a GET request. The curl
# options in $2 go through stdin because they carry credentials.
request() {
  local answer
  : > "$body"
  answer="$(printf '%s\n' "$2" | curl --config - --silent --show-error \
    --connect-timeout 10 --max-time 30 --retry 2 --retry-max-time 60 \
    --output "$body" \
    --write-out '%{http_code} %header{docker-content-digest}' "$1")" \
    || fail "Could not reach the registry: $1"
  status="${answer%% *}"
  digest="${answer#* }"
}

# Sets `digest` for image $1 and tag $2; empty if the tag does not exist.
# Call it directly, never in $(...) or a condition: `fail` has to end the script.
lookup() {
  local token
  request "https://$registry/token?service=$registry&scope=repository:$1:pull" \
    "user = \"$GITHUB_ACTOR:$GITHUB_TOKEN\""
  [[ "$status" == 200 ]] || fail "No registry token for $1: HTTP $status."
  token="$(jq -er '.token | strings' "$body")" \
    || fail "The registry returned no token for $1."

  request "https://$registry/v2/$1/manifests/$2" \
    "header = \"Authorization: Bearer $token\"
header = \"Accept: application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.list.v2+json, application/vnd.oci.image.manifest.v1+json, application/vnd.docker.distribution.manifest.v2+json\""
  if [[ "$status" == 404 ]] \
    && jq -e 'any(.errors[]; .code == "MANIFEST_UNKNOWN")' "$body" > /dev/null 2>&1; then
    digest=""
  elif [[ "$status" != 200 ]]; then
    fail "Could not check $1:$2: HTTP $status."
  elif [[ ! "$digest" =~ ^sha256:[0-9a-f]{64}$ ]]; then
    fail "The registry returned no valid digest for $1:$2."
  fi
}

tested=()
published=()
for image in "${images[@]}"; do
  lookup "$image" "sha-$GITHUB_SHA"
  [[ -n "$digest" ]] \
    || fail "No tested image $image for $GITHUB_SHA. Wait for CI Pipeline on main and run this again."
  tested+=("$digest")

  lookup "$image" "$version"
  [[ -z "$digest" || "$digest" == "${tested[${#tested[@]}-1]}" ]] \
    || fail "$image:$version already points to another image."
  published+=("$digest")
done

for i in "${!images[@]}"; do
  name="$registry/${images[$i]}"
  if [[ -n "${published[$i]}" ]]; then
    echo "$name:$version is already published with the tested image."
    continue
  fi
  # --prefer-index=false copies the manifest as is, so the digest is the same.
  docker buildx imagetools create --prefer-index=false \
    --tag "$name:$version" "$name@${tested[$i]}"
  lookup "${images[$i]}" "$version"
  [[ "$digest" == "${tested[$i]}" ]] \
    || fail "$name:$version does not match the tested image."
done

{
  echo "app=$registry/${images[0]}:$version@${tested[0]}"
  echo "thumbnailer=$registry/${images[1]}:$version@${tested[1]}"
} | tee -a "$GITHUB_OUTPUT"
