#!/usr/bin/env bash
set -euo pipefail

if [ "$(id -u)" -ne 0 ]; then
  echo "Execute como root: su - (ou sudo bash $0)"
  exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="$(cd "${SCRIPT_DIR}/../.." && pwd)"

echo "=== PPI - Instalacao/Atualizacao no Debian 12 ==="
echo "Diretorio do projeto: ${APP_DIR}"

# 1. Corrige fontes do APT caso a ISO cdrom:// ainda esteja ativa
if [ -f /etc/apt/sources.list ]; then
  sed -i '/^deb cdrom:/s/^/#/' /etc/apt/sources.list
  if ! grep -q "deb.debian.org/debian" /etc/apt/sources.list; then
    cat <<EOF >> /etc/apt/sources.list
deb http://deb.debian.org/debian bookworm main contrib non-free-firmware
deb http://deb.debian.org/debian bookworm-updates main contrib non-free-firmware
deb http://security.debian.org/debian-security bookworm-security main contrib non-free-firmware
EOF
  fi
fi

echo 'Acquire::ForceIPv4 "true";' > /etc/apt/apt.conf.d/99force-ipv4
rm -f /etc/apt/apt.conf

apt update
apt install -y ca-certificates curl gnupg git openssl openssh-server

# 2. Instala Node.js 22 LTS se necessario
NEED_NODE=1
if command -v node >/dev/null 2>&1; then
  NODE_MAJOR="$(node -v | sed 's/^v\([0-9]*\).*/\1/')"
  if [ "${NODE_MAJOR}" -ge 22 ] 2>/dev/null; then
    NEED_NODE=0
  fi
fi

if [ "${NEED_NODE}" -eq 1 ]; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt install -y nodejs
fi

echo "Node ativo: $(node -v)"

# 3. Instala dependencias e gera build de producao
cd "${APP_DIR}"
mkdir -p "${APP_DIR}/data"
npm install --legacy-peer-deps
npm run build

# 4. Cria .env preservando configuracoes existentes
if [ ! -f "${APP_DIR}/.env" ]; then
  cat <<EOF > "${APP_DIR}/.env"
NODE_ENV=production
PORT=3000
TZ=America/Boa_Vista
PPI_DB_PATH=${APP_DIR}/data/ppi.sqlite
PPI_SESSION_SECRET=$(openssl rand -hex 32)
GEMINI_API_KEY=
EOF
  chmod 600 "${APP_DIR}/.env"
fi

# 5. Configura servico systemd
NODE_BIN="$(command -v node)"
cat <<EOF > /etc/systemd/system/ppi.service
[Unit]
Description=PPI - Preco Publico Inteligente
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=${APP_DIR}
EnvironmentFile=${APP_DIR}/.env
ExecStart=${NODE_BIN} ${APP_DIR}/server.ts
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable ppi
systemctl restart ppi

IP_ADDR="$(hostname -I | awk '{print $1}')"
echo ""
echo "=== Instalacao concluida com sucesso ==="
echo "Status do servico:"
systemctl status ppi --no-pager -l | head -n 12 || true
echo ""
echo "Acesse no navegador: http://${IP_ADDR:-<IP-DA-VM>}:3000"
