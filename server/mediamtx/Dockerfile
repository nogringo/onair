FROM bluenviron/mediamtx:1.23.0 AS mediamtx

# The official image holds no tool at all, and the end-of-live hook runs curl.
FROM alpine:3.24
RUN apk add --no-cache curl
COPY --from=mediamtx /mediamtx /mediamtx
ENTRYPOINT ["/mediamtx"]
