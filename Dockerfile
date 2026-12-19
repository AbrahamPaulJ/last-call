# Last Call on InterSystems Supply Chain Orchestrator Community Edition.
# The build downloads the CrunchCo snapshot from the contest repository (pinned commit), loads it and builds the cubes,
# so the container starts with everything in place and needs no internet.
FROM containers.intersystems.com/intersystems/supplychainorchestrator-community:2026.1-1.7.3

ARG DATASET_COMMIT=90f15b90705043aab2cd79092db925acc3604a62
ARG DATASET_SHA256=55fd1631981403ba3f5cf5e318941b07dc62c870e5a65c12d9b4fa8d649343ce

USER root
RUN mkdir -p /opt/lastcall/data && chown -R ${ISC_PACKAGE_MGRUSER}:${ISC_PACKAGE_IRISGROUP} /opt/lastcall
USER ${ISC_PACKAGE_MGRUSER}
WORKDIR /opt/lastcall

COPY --chown=${ISC_PACKAGE_MGRUSER}:${ISC_PACKAGE_IRISGROUP} docker/get-data.sh docker/install.sh docker/
RUN bash docker/get-data.sh "$DATASET_COMMIT" "$DATASET_SHA256" data

COPY --chown=${ISC_PACKAGE_MGRUSER}:${ISC_PACKAGE_IRISGROUP} python python
COPY --chown=${ISC_PACKAGE_MGRUSER}:${ISC_PACKAGE_IRISGROUP} weather weather
COPY --chown=${ISC_PACKAGE_MGRUSER}:${ISC_PACKAGE_IRISGROUP} tests tests
COPY --chown=${ISC_PACKAGE_MGRUSER}:${ISC_PACKAGE_IRISGROUP} README.md README.md
COPY --chown=${ISC_PACKAGE_MGRUSER}:${ISC_PACKAGE_IRISGROUP} web web
COPY --chown=${ISC_PACKAGE_MGRUSER}:${ISC_PACKAGE_IRISGROUP} src src
RUN bash docker/install.sh

HEALTHCHECK --interval=5s --timeout=10s --start-period=120s --retries=24 \
  CMD curl -fsS http://localhost:52773/lastcall/api/health || exit 1
