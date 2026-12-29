#!/usr/bin/env bash
# Готує StockFlow до окремого репозиторію: переносить теку stockflow разом з її історією змін у корінь нової теки
# і пристосовує до цього перевірки GitHub Actions та опис Railway. Поточний репозиторій не змінюється.
#   bash stockflow/scripts/standalone-repo.sh <нова тека> <власник/назва репозиторію>
set -euo pipefail
target="${1:?Вкажіть теку, якої ще немає, наприклад ../stockflow}"
repository="${2:?Вкажіть майбутній репозиторій, наприклад ivan/stockflow}"
[ ! -e "$target" ] || { echo "Тека $target вже існує." >&2; exit 1; }
cd_root="$(git -C "$(dirname "$0")" rev-parse --show-toplevel)"
target="$(realpath -m "$target")"
cd "$cd_root"
[ -z "$(git status --porcelain -- stockflow)" ] || { echo "Є незбережені зміни в теці stockflow. Спершу зробіть commit." >&2; exit 1; }

commit="$(git subtree split --prefix=stockflow HEAD 2> /dev/null)"
git init -q -b main "$target"
git -C "$target" pull -q "$cd_root" "$commit"

mkdir -p "$target/.github/workflows"
# У приватному репозиторії хвилини GitHub обмежені, тому перевірки запускаються раз на зміну, а не на кожен push і ще раз
# для pull request. Гілки main і staging розгортає Railway: на їхні перевірки він чекає.
awk '
  /^on:/ { print "on:\n  push:\n    branches: [main, staging]\n  pull_request:\n  workflow_dispatch:\n"; skip = 1; next }
  /^defaults:/ { skip = 1; next }
  /^[a-z]/ { skip = 0 }
  !skip
' .github/workflows/stockflow.yml | sed -e 's# in stockflow/\.#.#' -e 's#stockflow/##g' > "$target/.github/workflows/stockflow.yml"
sed -i -E -e "s#(STOCKFLOW_REPOSITORY \?\? )\"[^\"]*\"#\1\"$repository\"#" -e 's#(STOCKFLOW_DIRECTORY \?\? )"[^"]*"#\1""#' "$target/.railway/railway.ts"
git -C "$target" add -A
git -C "$target" commit -qm "Move StockFlow to its own repository"

echo "Готово: $target, комітів: $(git -C "$target" rev-list --count HEAD)."
echo "Створіть на GitHub порожній приватний репозиторій $repository (без README) і виконайте:"
echo "  cd $target"
echo "  git remote add origin https://github.com/$repository.git"
echo "  git push -u origin main"
