# Records docs/demo.gif from live 1Claw calls: vhs docs/demo.tape
Output docs/demo.gif
Set Shell bash
Set FontSize 18
Set Width 1200
Set Height 560
Set Padding 20
Set TypingSpeed 25ms
Set Framerate 15
Set Theme "Catppuccin Mocha"

Hide
Type `export PS1='> ' && alias env-contract="node $PWD/src/env-contract.ts" && set -a && . ./.env && set +a && T=$(mktemp -d) && cp demo/* $T && cd $T && git init -q && clear` Enter
Wait
Show

Type "cat app.ts | grep env; tail -1 mail.py" Enter
Sleep 3s
Type "# will this start in production?" Enter
Type "env-contract prod/; echo exit $?" Enter
Wait@20s
Sleep 7s
