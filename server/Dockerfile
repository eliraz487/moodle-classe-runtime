FROM node:20-alpine

WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY tsconfig.json ./
COPY src ./src

ENV PORT=3002

EXPOSE 3002

CMD ["npm", "run", "start"]
