# Implantação Local em Debian 12 (Proxmox VE) via GitHub

## 1. Pré-requisitos no Debian (como root)
```bash
git clone https://github.com/SEU_USUARIO/SEU_REPOSITORIO.git /opt/ppi
bash /opt/ppi/deploy/debian-proxmox/install-debian.sh
```

O script `install-debian.sh` executa automaticamente:
- Correção do `sources.list` (remove `cdrom://` e habilita IPv4 no `apt`)
- Instalação do Node.js 22 LTS, `git`, `curl`, `openssl` e `openssh-server`
- `npm install` e `npm run build`
- Criação do arquivo `.env` (sem sobrescrever se já existir)
- Configuração e inicialização automática do serviço `systemd` (`ppi.service`) na porta `3000`

## 2. Atualizações futuras via GitHub
```bash
cd /opt/ppi && git pull && bash deploy/debian-proxmox/install-debian.sh
```

## 3. Alternativa com Docker Compose (PostgreSQL 16 + pgvector e Redis)
```bash
cd /opt/ppi/deploy/debian-proxmox
export PPI_SESSION_SECRET=$(openssl rand -hex 32)
export GEMINI_API_KEY="sua_chave_gemini_opcional"
docker compose up -d --build
```

Acesse `http://<IP-DA-VM-PROXMOX>:3000` e conclua a criação da conta de Administrador no primeiro acesso.
