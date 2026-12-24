#!/usr/bin/env bash
set -euo pipefail
# shellcheck source=scripts/poolnoodle-compose.sh
source "$(dirname "$0")/poolnoodle-compose.sh"

# Parse this function completely before Git replaces the script on disk.
update_poolnoodle() {
    local branch target status path
    if [[ ${1:-} == --help || ${1:-} == -h ]]; then
        echo 'Usage: ./scripts/update.sh [branch]   (defaults to the current branch on origin)'
        return
    fi
    (( $# <= 1 )) || fail 'Expected at most one branch name.'
    branch=${1-$(git branch --show-current)}
    [[ -n $branch && $(git check-ref-format --branch "$branch" 2>/dev/null) == "$branch" ]] ||
        fail 'Specify a valid branch name, e.g. codex/home-videos.'
    lock_deployment
    load_settings
    status=$(git status --porcelain --untracked-files=normal)
    [[ -z $status ]] || fail 'The checkout has local changes. Review git status before updating.'

    echo "Fetching origin/$branch..."
    git fetch --no-tags origin "refs/heads/$branch"
    target=$(git rev-parse --verify 'FETCH_HEAD^{commit}')
    for path in scripts/{deploy,update,poolnoodle-compose}.sh "${files[@]}"; do
        git cat-file -e "$target:$path" 2>/dev/null ||
            fail "The branch lacks $path. Keeping the current checkout."
    done
    if git show-ref --verify --quiet "refs/heads/$branch"; then
        git merge-base --is-ancestor "refs/heads/$branch" "$target" ||
            fail "Local $branch has commits outside origin/$branch. Refusing to reset it."
        git switch --no-guess --no-overwrite-ignore "$branch"
        git merge --ff-only --no-overwrite-ignore "$target"
    else
        git switch --no-overwrite-ignore --no-track -c "$branch" "$target"
    fi
    [[ $(git rev-parse HEAD) == "$target" ]] || fail 'Checkout does not match the fetched commit.'
    exec ./scripts/deploy.sh
}

update_poolnoodle "$@"
