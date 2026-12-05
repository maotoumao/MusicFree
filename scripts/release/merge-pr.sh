# shellcheck shell=bash
# 发布工作流共用：把当前 HEAD（在 $BASE 最新提交上做好的一个提交）经 PR 合入 $BASE。
# 用法：source 本文件后调用 merge_via_pr。两个 App 仓库各存一份，内容保持一致。
#
# 分工：GITHUB_TOKEN（GH_TOKEN）推分支、批准、合并；发版 bot（BOT_TOKEN）开 PR。
# PR 作者不能批准自己的 PR，所以作者与审批人是两个身份。
# 需要环境变量 GH_TOKEN、BOT_TOKEN、BASE、GITHUB_REPOSITORY；仓库 Settings → Actions → General 打开
# "Allow GitHub Actions to create and approve pull requests"，并允许 squash 合并。
#
# 本文件里的函数都会在 `merge_via_pr ... || rc=$?` 里调用，这时 set -e 不生效，每条命令都要自己判失败。

# 等 GitHub 算完能否合并：同一提交、目标仍是 $BASE、连续两次结果一致（刚换头时可能读到上一个头的旧值）。
# 输出 true / false；超时或读取失败输出空
_mp_wait_mergeable() {
  local pr=$1 sha=$2 json head base value last=
  for _ in $(seq 1 36); do
    if json=$(gh api "repos/${GITHUB_REPOSITORY}/pulls/${pr}"); then
      head=$(jq -r '.head.sha' <<< "$json")
      base=$(jq -r '.base.ref' <<< "$json")
      value=$(jq -r '.mergeable' <<< "$json")
      if [ "$head" = "$sha" ] && [ "$base" = "$BASE" ] && [ "$value" != null ]; then
        if [ "$value" = "$last" ]; then
          echo "$value"
          return 0
        fi
        last=$value
      else
        last=
      fi
    fi
    sleep 5
  done
}

# 放弃这次的 PR 与分支（失败只告警）
_mp_drop() {
  local pr=$1 branch=$2
  gh api -X PATCH "repos/${GITHUB_REPOSITORY}/pulls/${pr}" -f state=closed --silent || echo "::warning::Could not close PR #${pr}."
  gh api -X DELETE "repos/${GITHUB_REPOSITORY}/git/refs/heads/${branch}" --silent || echo "::warning::Could not delete ${branch}."
}

# merge_via_pr <分支> <标题> <PR 正文> <允许的改动>...
#   允许的改动：PR 相对 $BASE 的改动清单，形如 "modified:a.md modified:b.json"（按文件名排序、空格分隔）；
#   给多个表示符合任一即可。
# 返回 0：已合并，MERGED_PR / MERGED_SHA 为结果，并尝试删分支；
#   返回 10：与 $BASE 冲突，已尝试关掉 PR、删分支（失败只告警），调用方在最新 $BASE 上重做后再调；
#   其他：失败，PR 留着便于排查，排查完手动关掉。
merge_via_pr() {
  local branch=$1 title=$2 body=$3
  shift 3
  local repo_api="repos/${GITHUB_REPOSITORY}" head_sha pr mergeable files allowed ok=false out
  MERGED_PR=
  MERGED_SHA=
  head_sha=$(git rev-parse HEAD) || return 1
  git push origin "HEAD:refs/heads/${branch}" || return 1
  pr=$(GH_TOKEN="$BOT_TOKEN" gh api -X POST "${repo_api}/pulls" \
    -f title="$title" -f head="$branch" -f base="$BASE" -f body="$body" --jq '.number') || return 1

  mergeable=$(_mp_wait_mergeable "$pr" "$head_sha")
  if [ -z "$mergeable" ]; then
    echo "::error::GitHub has not reported whether PR #${pr} (${head_sha} into ${BASE}) can be merged."
    return 1
  fi
  # 按固定的提交核对改动（PR 的文件列表跟着当前头走）
  files=$(gh api "${repo_api}/compare/${BASE}...${head_sha}" --jq '[.files[] | "\(.status):\(.filename)"] | sort | join(" ")') || return 1
  for allowed in "$@"; do
    if [ "$files" = "$allowed" ]; then
      ok=true
    fi
  done
  if [ "$ok" != true ]; then
    echo "::error::PR #${pr} changes unexpected files (${files}); not merging."
    return 1
  fi
  if [ "$mergeable" = false ]; then
    echo "PR #${pr} conflicts with ${BASE}."
    _mp_drop "$pr" "$branch"
    return 10
  fi
  # 核对过内容才批准，批准钉在这次提交上
  if ! out=$(gh api -X POST "${repo_api}/pulls/${pr}/reviews" \
    -f event=APPROVE -f commit_id="$head_sha" -f body="发布工作流已核对改动范围：${files}" 2>&1); then
    echo "$out"
    echo "::error::Could not approve PR #${pr}. Enable \"Allow GitHub Actions to create and approve pull requests\" in the repository's Actions settings."
    return 1
  fi

  for _ in 1 2 3; do
    # 目标分支可能在等待期间被改走：合并前再确认一次
    if [ "$(gh api "${repo_api}/pulls/${pr}" --jq '.base.ref')" != "$BASE" ]; then
      echo "::error::PR #${pr} no longer targets ${BASE}; not merging."
      return 1
    fi
    # sha 钉住核对过的提交：分支在这之后被改动则合并失败
    if out=$(gh api -X PUT "${repo_api}/pulls/${pr}/merge" \
      -f merge_method=squash -f sha="$head_sha" -f commit_title="${title} (#${pr})" 2>&1); then
      MERGED_SHA=$(jq -r '.sha' <<< "$out")
      # 确认合并结果确实进了 $BASE
      out=$(gh api "${repo_api}/compare/${MERGED_SHA}...${BASE}" --jq '.status') || return 1
      if [ "$out" != ahead ] && [ "$out" != identical ]; then
        echo "::error::PR #${pr} was merged as ${MERGED_SHA}, which is not on ${BASE} (${out})."
        return 1
      fi
      MERGED_PR=$pr
      gh api -X DELETE "${repo_api}/git/refs/heads/${branch}" --silent || echo "::warning::Could not delete ${branch}."
      return 0
    fi
    echo "$out"
    # 批准之后 $BASE 被改动、与之冲突：交给调用方重做
    if [ "$(_mp_wait_mergeable "$pr" "$head_sha")" = false ]; then
      echo "PR #${pr} now conflicts with ${BASE}."
      _mp_drop "$pr" "$branch"
      return 10
    fi
    sleep 5
  done
  echo "::error::Could not merge PR #${pr}. Check that ${BASE}'s protection needs at most 1 approval and that squash merging is allowed."
  return 1
}
