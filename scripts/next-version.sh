#!/usr/bin/env bash
# Prints the next release version: year.month.number, for example 2026.12.1. The number starts
# again at 1 each month. It counts the tags of this checkout, so fetch them first.
set -euo pipefail
month=$(TZ=Europe/Istanbul date +%Y.%-m)
last=$(git tag --list "$month.*" | sed -nE 's/^[0-9]+\.[0-9]+\.([0-9]+)$/\1/p' | sort -n | tail -n 1)
echo "$month.$((${last:-0} + 1))"
