set -eu
umask 077
ulimit -f 8192
export TMPDIR=/work HOME=/work

case "$1" in
    python) source=main.py ;;
    javascript) source=main.js ;;
    c) source=main.c ;;
    cpp) source=main.cpp ;;
    java) source=Main.java ;;
    *) exit 125 ;;
esac

IFS= read -r encoded
printf '%s' "$encoded" | base64 -d > "$source"

case "$1" in
    python) python -m py_compile main.py >&2 || exit 65; program=(python -I -B main.py) ;;
    javascript) node --check main.js >&2 || exit 65; program=(node --max-old-space-size=128 main.js) ;;
    c) gcc -std=c17 -O2 main.c -o main >&2 || exit 65; program=(./main) ;;
    cpp) g++ -std=c++20 -O2 main.cpp -o main >&2 || exit 65; program=(./main) ;;
    java)
        javac -J-XX:ActiveProcessorCount=1 -J-Xmx128m Main.java >&2 || exit 65
        program=(java -XX:ActiveProcessorCount=1 -Xmx128m Main)
        ;;
esac

"${program[@]}" || exit 1
