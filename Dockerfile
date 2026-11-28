FROM node:22-bookworm-slim
WORKDIR /app
COPY package.json server.js store.js ./
COPY public ./public
ENV PORT=8741
ENV DATA_PATH=/data/list.sqlite
EXPOSE 8741
VOLUME ["/data"]
CMD ["node", "--disable-warning=ExperimentalWarning", "server.js"]
