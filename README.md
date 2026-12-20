# Soundguess

Jogo de linha do tempo musical para 2 a 10 jogadores, cada um no próprio celular.
Uma música misteriosa toca (trecho de 30 s), o jogador da vez decide onde ela entra na sua
linha do tempo, os outros podem gastar fichas para contestar. Vence quem completar a linha
com o número de cartas escolhido (padrão: 10).

## Regras implementadas

- Cada jogador começa com 1 carta (já revelada) e 2 fichas.
- Na sua vez: ouça, toque em “+” onde a música entra e confirme.
- Opcional: digitar título e artista. Acertou os dois, ganha 1 ficha (máximo 5). A comparação ignora acentos, maiúsculas, parênteses e pequenos erros de digitação.
- Contestação (20 s): quem tem ficha pode gastar 1 para escolher outro lugar na mesma linha do tempo. A ficha é gasta mesmo que erre.
- Revelação: se o jogador da vez acertou, a carta é dele. Se errou, a carta vai para o primeiro contestador que acertou (no próprio baralho). Se ninguém acertou, é descartada.
- Anos iguais valem para os dois lados. Pular música custa 1 ficha.
- O anfitrião pode pular a vez de alguém que saiu ou travou.
- Quem perde a conexão volta sozinho para a mesma vaga.

## Rodar no computador

```bash
npm install
npm start          # http://localhost:3000
npm test           # testes das regras
```

Para testar sem internet use músicas falsas: `FAKE_SONGS=1 npm start`.

## Publicar para jogar com amigos (exemplo: Render)

O servidor usa WebSocket, então precisa de um serviço que rode Node continuamente
(não serve hospedagem só de arquivos estáticos).

1. Suba esta pasta em um repositório no GitHub.
2. Em render.com: New > Web Service > escolha o repositório.
3. Build command: `npm install`. Start command: `npm start`. Plano gratuito basta.
4. Abra a URL gerada no celular, crie a sala e compartilhe o link ou o código de 4 letras.

Railway, Fly.io e qualquer VPS com Node 18+ também funcionam. No plano gratuito do Render
o serviço “dorme” após alguns minutos sem uso e demora cerca de 1 minuto para acordar.

## Como as músicas são escolhidas

- Fonte: API de busca do iTunes (grátis, sem chave), que fornece o trecho de 30 s e a data de lançamento.
- “Sucessos conhecidos” sorteia artistas de uma lista (arquivo `songs.js`, fácil de editar).
  “Aleatório total” sorteia palavras e pode trazer músicas obscuras.
- O ano usado é o **mais antigo** entre as versões encontradas da mesma música, para não cair em remasterizações. Ainda pode haver erros em músicas pouco conhecidas.
- Versões ao vivo, karaokê, tributos e instrumentais são ignoradas.
- A Apple limita cerca de 20 consultas por minuto por IP. O servidor já espaça as chamadas, então o início da partida pode levar alguns segundos.

## Estrutura

- `server.js`: HTTP + WebSocket e salas
- `game.js`: regras e estado do jogo (sem dependências de rede)
- `songs.js`: busca e limpeza das músicas
- `public/`: interface do celular (HTML, CSS e JS puro)
- `test/`: testes das regras

## Observações

- Confira os termos de uso da API do iTunes/Apple Music antes de divulgar o jogo publicamente.
- Salas ficam na memória do servidor: reiniciar o servidor encerra as partidas em andamento.
