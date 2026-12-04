#!/usr/bin/env bash
set -Eeuo pipefail

usage() { echo "Usage: $0 <backup.tar.gz> <new-empty-destination>" >&2; exit 2; }
[[ $# -eq 2 ]] || usage
archive=$1
destination=$2
[[ -f "$archive" ]] || { echo "Backup archive not found: $archive" >&2; exit 1; }
command -v tar >/dev/null 2>&1 || { echo "Required command: tar" >&2; exit 1; }

parent=$(dirname -- "$destination")
name=$(basename -- "$destination")
mkdir -p -- "$parent"
parent=$(cd -- "$parent" && pwd -P)
destination="$parent/$name"
[[ ! -e "$destination" && ! -L "$destination" ]] || { echo "Restore destination already exists; choose a new path." >&2; exit 1; }

listing=$(tar -tzf "$archive")
[[ -n "$listing" ]] || { echo "Backup archive is empty." >&2; exit 1; }
while IFS= read -r verbose_entry; do
  kind=${verbose_entry:0:1}
  [[ "$kind" == "-" || "$kind" == "d" ]] || { echo "Unsupported link or special file in archive." >&2; exit 1; }
done < <(LC_ALL=C tar -tvzf "$archive")
while IFS= read -r entry; do
  clean=${entry#./}
  [[ "$clean" != /* ]] || { echo "Unsafe absolute path in archive." >&2; exit 1; }
  [[ "$clean" == "." || "$clean" == "" ]] && continue
  case "/$clean/" in */../*) echo "Unsafe parent traversal in archive." >&2; exit 1;; esac
  case "$clean" in database|database/*|worlds|worlds/*) ;; *) echo "Unexpected backup entry: $entry" >&2; exit 1;; esac
done <<< "$listing"

tmp=$(mktemp -d "$parent/.${name}.restore.XXXXXX")
cleanup() { [[ -z "${tmp:-}" ]] || rm -rf -- "$tmp"; }
trap cleanup EXIT INT TERM
tar --no-same-owner --no-same-permissions -xzf "$archive" -C "$tmp"
[[ -d "$tmp/database" && -d "$tmp/worlds" ]] || { echo "Backup must contain database/ and worlds/." >&2; exit 1; }
mv -- "$tmp" "$destination"
tmp=''
trap - EXIT INT TERM
printf 'Restore completed: %s\n' "$destination"
