# Shopware plugin builder: shopware-cli plus prepared Shopware checkouts, so building a
# plugin's Administration and Storefront JS takes seconds instead of minutes.
FROM ghcr.io/shopware/shopware-cli:0.22.1

# Shopware versions prepared inside the image. Others are prepared on first use in /cache.
ARG SHOPWARE_VERSIONS="6.7.0.0"

ENV SWB_BAKED_DIR=/opt/shopware \
    SWB_CACHE_DIR=/cache \
    SWB_WORKSPACE=/ext \
    NPM_CONFIG_UPDATE_NOTIFIER=false

WORKDIR /opt/swb

COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund --loglevel=error

COPY php/composer.json php/composer.lock php/
RUN cd php && composer install --no-dev --no-interaction --quiet --optimize-autoloader

COPY php/resolve.php php/
COPY shopware/ shopware/
COPY example/ example/
COPY lib/core.js lib/prepare-worker.js lib/

# Release list for resolving version constraints offline (refreshed at runtime when needed).
RUN node -e "fetch('https://repo.packagist.org/p2/shopware/core.json').then(r=>r.json()).then(d=>require('fs').writeFileSync('shopware-versions.json',JSON.stringify(d.packages['shopware/core'].map(p=>p.version_normalized))))"

RUN for v in $SHOPWARE_VERSIONS; do node lib/prepare-worker.js "$v" "/opt/shopware/$v" || exit 1; done

COPY lib/mcp.js lib/
COPY bin/ bin/
RUN chmod +x bin/swb.js && ln -s /opt/swb/bin/swb.js /usr/local/bin/swb \
    && mkdir -p /cache /ext && chmod 1777 /cache

LABEL org.opencontainers.image.source="https://github.com/kandosol/shopware-plugin-builder" \
      org.opencontainers.image.description="Builds Shopware plugin Administration and Storefront JS in seconds, with CLI and MCP server" \
      org.opencontainers.image.licenses="MIT"

WORKDIR /ext
ENTRYPOINT ["/usr/local/bin/swb"]
CMD ["help"]
