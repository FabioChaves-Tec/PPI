FROM node:22-bookworm-slim

WORKDIR /app

ENV TZ=America/Boa_Vista

COPY package*.json ./
RUN npm install --legacy-peer-deps

COPY . .
RUN npm run build

RUN mkdir -p /app/data

EXPOSE 3000

CMD ["node", "server.ts"]
