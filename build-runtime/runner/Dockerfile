# BuildKit named context runner-inputs is the verified output directory from
# deploy/prepare-image.mjs. It contains the exact public code, pinned binary,
# qualified dependency inventory/lock and licenses; never a private Source export.
FROM node:24.22.3-bookworm@sha256:2f6533894e81c654764273b03a065aa3265fa50db292ba8348b6c4bb77233e98

COPY --from=runner-inputs /layer/ /
RUN test -x /usr/bin/setpriv && test -x /usr/bin/prlimit && test -x /usr/bin/du \
    && echo '24f30faa845410547a4fdeaa8d083e2eb9e95438b996ca76a0102ff8ef171334  /usr/local/bin/bazel' | sha256sum --check --strict \
    && test -s /opt/flightdeck/dependencies/cache-manifest.json \
    && test -s /opt/flightdeck/dependencies/MODULE.bazel.lock \
    && test -s /opt/flightdeck/licenses/BAZEL-LICENSE \
    && test -s /opt/flightdeck/licenses/FLIGHTDECK-LICENSE \
    && chmod 0555 /usr/local/bin/bazel \
    && chmod 0755 /work /work/flightdeck \
    && chmod 0700 /var/lib/flightdeck-runner

WORKDIR /opt/flightdeck/build-runtime
USER 0:0
EXPOSE 8080
ENTRYPOINT ["node", "/opt/flightdeck/build-runtime/runner/server.mjs"]
