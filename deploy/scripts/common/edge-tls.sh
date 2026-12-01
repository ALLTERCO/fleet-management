# shellcheck shell=bash

edge_tls_options_yaml() {
  local ssl_mode="$1"
  local tls_min="${FM_TLS_MIN_VERSION:-VersionTLS12}"
  local tls_sni_strict="false"
  [ "$ssl_mode" = "letsencrypt" ] && tls_sni_strict="${FM_TLS_SNI_STRICT:-true}"
  cat <<EOF
tls:
  options:
    default:
      minVersion: ${tls_min}
      sniStrict: ${tls_sni_strict}
      cipherSuites:
        - TLS_AES_256_GCM_SHA384
        - TLS_AES_128_GCM_SHA256
        - TLS_CHACHA20_POLY1305_SHA256
        - TLS_ECDHE_ECDSA_WITH_AES_256_GCM_SHA384
        - TLS_ECDHE_RSA_WITH_AES_256_GCM_SHA384
        - TLS_ECDHE_ECDSA_WITH_AES_128_GCM_SHA256
        - TLS_ECDHE_RSA_WITH_AES_128_GCM_SHA256
        - TLS_ECDHE_ECDSA_WITH_CHACHA20_POLY1305
        - TLS_ECDHE_RSA_WITH_CHACHA20_POLY1305
      curvePreferences:
        - X25519
        - CurveP256
EOF
}
