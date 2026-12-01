# Implantação Local em Debian (Proxmox VE)

## Pré-requisitos na VM/LXC Debian 12 (Bookworm)
```bash
sudo apt update && sudo apt install -y ca-certificates curl gnupg git
# Instalar Docker + Docker Compose plugin ou Node.js 22 LTS
```

## Subir com Docker Compose (inclui PostgreSQL 16 + pgvector e Redis)
```bash
cd deploy/debian-proxmox
export PPI_SESSION_SECRET=$(openssl rand -hex 32)
export GEMINI_API_KEY="sua_chave_gemini_opcional"
docker compose up -d --build
```

## Subir diretamente com Node.js 22 no Debian
```bash
npm ci
npm run build
TZ=America/Boa_Vista PORT=3000 NODE_ENV=production node server.ts
```

Acesse `http://<IP-DA-VM-PROXMOX>:3000` e conclua a criação da conta de Administrador no primeiro acesso.
