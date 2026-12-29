### Buildtime
FROM mirror.gcr.io/library/node:22-alpine AS builder

WORKDIR /mallow

RUN corepack enable

COPY package.json yarn.lock .yarnrc.yml tsconfig.json postcss.config.mjs next.config.ts tailwind.config.ts .eslintrc.json ./

RUN yarn install --immutable

COPY src ./src
COPY public ./public

# The build cache (hundreds of MB) is useless at runtime
RUN yarn build && rm -rf .next/cache

### Runtime
FROM mirror.gcr.io/library/node:22-alpine AS runtime

WORKDIR /mallow

RUN corepack enable

COPY package.json yarn.lock .yarnrc.yml ./

RUN yarn workspaces focus --all --production && yarn cache clean --all

COPY --from=builder /mallow/.next ./.next
COPY --from=builder /mallow/public ./public

EXPOSE 3000

CMD ["yarn", "start"]
