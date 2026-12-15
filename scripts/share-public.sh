#!/usr/bin/env bash
# 备用方案：用系统自带的 ssh 把本机文字版临时映射到一个 HTTPS 公用地址
# （localhost.run 免费 SSH 隧道；免费档可能限速、可能轮换域名）。
# 推荐优先用 `npm run share`（Tunnelmole）。保持此终端连接，断开后地址即失效。
set -euo pipefail

PORT="${PORT:-4173}"
echo "正在通过 localhost.run 建立临时公用地址（保持本窗口运行，断开即失效）…" >&2
exec ssh \
  -o StrictHostKeyChecking=accept-new \
  -o ServerAliveInterval=30 \
  -o ServerAliveCountMax=3 \
  -o ExitOnForwardFailure=yes \
  -R "80:127.0.0.1:${PORT}" \
  nokey@localhost.run
