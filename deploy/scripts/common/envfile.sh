#!/usr/bin/env bash
# Reads KEY=VALUE state files without running them as shell code.

# Raw value of the last KEY=VALUE line, byte for byte. One pair of
# surrounding quotes is dropped, as Compose and the shell both do.
# It never validates: the KDF salt must come back exactly as stored.
envfile_get() {
    local file="$1" key="$2" line value=""
    [ -f "$file" ] || return 1
    while IFS= read -r line || [ -n "$line" ]; do
        case "$line" in
            "$key="*) value="${line#"$key"=}" ;;
        esac
    done < "$file"
    case "$value" in
        \'*\') [ "${#value}" -ge 2 ] && value="${value:1:${#value}-2}" ;;
        \"*\") [ "${#value}" -ge 2 ] && value="${value:1:${#value}-2}" ;;
    esac
    printf '%s' "$value"
}

# A value any reader can carry: only a line break cannot be stored.
envfile_value_ok() {
    case "$1" in
        *$'\n'* | *$'\r'*) return 1 ;;
    esac
    return 0
}

# Plain text safe to write with no quotes at all.
_envfile_plain_ok() {
    case "$1" in
        '' | *[!A-Za-z0-9_.@%+=:,/!^-]*) return 1 ;;
    esac
    return 0
}

# Encodes one value so Docker Compose's env-file parser and envfile_read give
# back the same bytes. Plain text stays as is; text with no ' and no \ goes in
# single quotes (literal, no interpolation); the rest goes in double quotes with
# \ " $ escaped. Compose syntax:
# https://docs.docker.com/compose/how-tos/environment-variables/variable-interpolation/
envfile_quote() {
    local v="$1"
    envfile_value_ok "$v" || return 1
    if [ -z "$v" ] || _envfile_plain_ok "$v"; then
        printf '%s' "$v"
        return 0
    fi
    case "$v" in
        *\'* | *\\*)
            v="${v//\\/\\\\}"
            v="${v//\"/\\\"}"
            v="${v//\$/\\\$}"
            printf '"%s"' "$v"
            ;;
        *) printf "'%s'" "$v" ;;
    esac
}

# KEY=value line. The KDF salt is written raw, as it always was.
envfile_line() {
    local key="$1" value="$2" enc
    if [ "$key" = "FM_SECRET_KDF_SALT" ]; then
        envfile_value_ok "$value" || return 1
        printf '%s=%s\n' "$key" "$value"
        return 0
    fi
    enc="$(envfile_quote "$value")" || return 1
    printf '%s=%s\n' "$key" "$enc"
}

# Decodes the text after KEY= the way Compose reads it. Returns 1 for text it
# would interpolate or cannot close.
_envfile_decode() {
    local raw="$1" out="" i ch next n
    case "$raw" in
        \'*\')
            raw="${raw:1:${#raw}-2}"
            # Compose's docs say single quotes are literal, yet it unescapes \' there;
            # a value that depends on that is refused instead of guessed.
            case "$raw" in *"\\'"*) return 1 ;; esac
            printf '%s' "$raw"
            return 0 ;;
        \"*\")
            raw="${raw:1:${#raw}-2}"
            n=${#raw}
            i=0
            while [ "$i" -lt "$n" ]; do
                ch="${raw:i:1}"
                if [ "$ch" = "\\" ] && [ $((i + 1)) -lt "$n" ]; then
                    next="${raw:i+1:1}"
                    case "$next" in
                        \\) out+=\\; i=$((i + 2)); continue ;;
                        '"') out+='"'; i=$((i + 2)); continue ;;
                        '$') out+='$'; i=$((i + 2)); continue ;;
                        n) out+=$'\n'; i=$((i + 2)); continue ;;
                        r) out+=$'\r'; i=$((i + 2)); continue ;;
                        t) out+=$'\t'; i=$((i + 2)); continue ;;
                    esac
                elif [ "$ch" = '$' ] || [ "$ch" = '"' ]; then
                    return 1
                fi
                out+="$ch"
                i=$((i + 1))
            done
            printf '%s' "$out"
            return 0 ;;
    esac
    case "$raw" in
        *'$'*) return 1 ;;
    esac
    printf '%s' "$raw"
}

# Decoded value of the last KEY=VALUE line (not for the KDF salt, see envfile_get).
envfile_read() {
    local file="$1" key="$2" line raw="" found=0
    [ -f "$file" ] || return 1
    # One reader for the salt, so no path can see it decoded or empty.
    if [ "$key" = "FM_SECRET_KDF_SALT" ]; then
        envfile_get "$file" "$key"
        return
    fi
    while IFS= read -r line || [ -n "$line" ]; do
        case "$line" in
            "$key="*) raw="${line#"$key"=}"; found=1 ;;
        esac
    done < "$file"
    [ "$found" = 1 ] || return 0
    _envfile_decode "$raw"
}

_envfile_key_ok() {
    case "$1" in
        '' | [!A-Z_]* | *[!A-Z0-9_]*) return 1 ;;
        PATH | IFS | ENV | BASH_ENV | SHELLOPTS | BASHOPTS | PS4 | PROMPT_COMMAND | LD_* | DYLD_*) return 1 ;;
    esac
    return 0
}

# Sets each KEY=VALUE of the file as a shell variable (never exports, never
# evaluates). Comments and blank lines are skipped. Values are decoded as
# Compose does (see envfile_quote); the KDF salt is read raw.
# Returns 1 on a line that is not KEY=VALUE or a quoted value it cannot take.
envfile_load() {
    local file="$1" line key value
    [ -f "$file" ] || return 0
    while IFS= read -r line || [ -n "$line" ]; do
        case "$line" in
            '' | '#'* ) continue ;;
        esac
        key="${line%%=*}"
        if [ "$key" = "$line" ] || ! _envfile_key_ok "$key"; then
            echo "envfile: ignoring a line that is not KEY=VALUE in $file" >&2
            return 1
        fi
        value="${line#*=}"
        if [ "$key" = "FM_SECRET_KDF_SALT" ]; then
            value="$(envfile_get "$file" FM_SECRET_KDF_SALT)"
        else
            if ! value="$(_envfile_decode "$value" && printf x)"; then
                echo "envfile: $key has a value this reader will not take in $file" >&2
                return 1
            fi
            value="${value%x}"
        fi
        printf -v "$key" '%s' "$value"
    done < "$file"
}
