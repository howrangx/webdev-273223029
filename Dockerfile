# Starts from the official Node 22 image on Alpine Linux, a small base with nothing else installed.
FROM node:22-alpine

# Marks this as production, which makes the app require PUBLIC_BASE_URL and makes npm and Express run in production mode.
ENV NODE_ENV=production

# Puts the app in /app and runs every later command from there.
WORKDIR /app

# Copies only the package files first, so the dependency layer is rebuilt only when they change.
COPY package.json package-lock.json ./

# Installs exactly the locked runtime dependencies, without development ones.
RUN npm ci --omit=dev

# Copies the rest of the code, minus everything .dockerignore leaves out.
COPY . .

# Runs the app as the image's unprivileged node user instead of root.
USER node

# Documents that the app listens on port 3000 inside the container.
EXPOSE 3000

# Starts the server the same way npm start does, reading a .env file only if one exists.
CMD ["node", "--env-file-if-exists=.env", "src/server.js"]
