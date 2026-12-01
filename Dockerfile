FROM node:24-alpine
WORKDIR /app
COPY package.json ./
COPY src ./src
ENV NODE_ENV=production
ENV DB_PATH=/data/wallet.sqlite
EXPOSE 3000
CMD ["npm", "start"]
