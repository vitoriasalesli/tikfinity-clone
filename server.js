const fs = require("fs");
const path = require("path");
const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const tiktokConnector = require("tiktok-live-connector");

const TikTokConnection =
    tiktokConnector.TikTokLiveConnection ||
    tiktokConnector.WebcastPushConnection ||
    tiktokConnector.default ||
    tiktokConnector;

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static("public"));

const PORT = process.env.PORT || 3000;
const TIKTOK_USERNAME = "cafehreserva";
const SEGUNDOS_POR_MOEDA = 5; // 2 moedas = +10 segundos
const STATE_FILE = path.join(__dirname, "timer-state.json");

function carregarTempoInicial() {
    try {
        if (fs.existsSync(STATE_FILE)) {
            const raw = fs.readFileSync(STATE_FILE, "utf8");
            const parsed = JSON.parse(raw);
            if (typeof parsed.tempo === "number" && Number.isFinite(parsed.tempo) && parsed.tempo >= 0) {
                return Math.floor(parsed.tempo);
            }
        }
    } catch (err) {
        console.error("Não foi possível ler timer-state.json, usando 3600s:", err.message || err);
    }
    return 3600;
}

function salvarTempo(valor) {
    try {
        fs.writeFileSync(STATE_FILE, JSON.stringify({ tempo: valor }, null, 2), "utf8");
    } catch (err) {
        console.error("Erro ao salvar timer-state.json:", err.message || err);
    }
}

let tempo = carregarTempoInicial();
let conectadoNaLive = false;
let reconectando = false;

function adicionarSegundos(segundos, motivo = "") {
    if (!Number.isFinite(segundos) || segundos <= 0) return;
    tempo += Math.floor(segundos);
    salvarTempo(tempo);
    io.emit("tempo", tempo);
    if (motivo) {
        console.log(`+${Math.floor(segundos)}s (${motivo}) | Tempo atual: ${tempo}s`);
    }
}

function isOfflineError(err) {
    if (!err) return false;
    const texto = typeof err === "string" ? err : JSON.stringify(err);
    return (
        err.name === "UserOfflineError" ||
        (err.exception && err.exception.name === "UserOfflineError") ||
        (err.message && err.message.includes("isn't online")) ||
        texto.includes("UserOfflineError") ||
        texto.includes("isn't online")
    );
}

function iniciarConexaoTikTok() {
    if (reconectando || conectadoNaLive) return;
    reconectando = true;

    const tiktokLive = new TikTokConnection(TIKTOK_USERNAME, {});

    tiktokLive.on("gift", (data) => {
        if (data.repeatEnd || !data.giftType || data.giftType === 1) {
            const repeatCount = data.repeatCount || 1;
            const diamondCount = data.diamondCount || 0;
            const totalMoedas = diamondCount * repeatCount;
            const segundosGanhos = totalMoedas * SEGUNDOS_POR_MOEDA;

            adicionarSegundos(
                segundosGanhos,
                `${data.uniqueId || "alguem"} mandou ${repeatCount}x ${data.giftName || "presente"} (${totalMoedas} moedas)`
            );
        }
    });

    tiktokLive.on("disconnected", () => {
        conectadoNaLive = false;
        reconectando = false;
        console.log("Desconectado do TikTok LIVE. Tentando reconectar em 10s...");
        setTimeout(iniciarConexaoTikTok, 10000);
    });

    tiktokLive.on("error", (err) => {
        if (!isOfflineError(err)) {
            console.error("Erro no evento do TikTok LIVE:", err && err.message ? err.message : err);
        }
    });

    tiktokLive
        .connect()
        .then((state) => {
            conectadoNaLive = true;
            reconectando = false;
            console.log(`Conectado ao TikTok LIVE na sala ${state.roomId} (@${TIKTOK_USERNAME})`);
        })
        .catch((err) => {
            conectadoNaLive = false;
            reconectando = false;
            const msg = err && err.message ? err.message : err;
            console.log(`Aguardando live de @${TIKTOK_USERNAME} (${msg}). Tentando de novo em 15s...`);
            setTimeout(iniciarConexaoTikTok, 15000);
        });
}

io.on("connection", (socket) => {
    console.log("Cliente conectado");

    socket.emit("tempo", tempo);

    socket.on("adicionarTempo", (segundos) => {
        adicionarSegundos(Number(segundos), "painel admin");
    });
});

setInterval(() => {
    if (tempo > 0) {
        tempo--;
    }

    io.emit("tempo", tempo);
}, 1000);

setInterval(() => {
    salvarTempo(tempo);
}, 10000);

server.listen(PORT, () => {
    console.log(`Servidor rodando em http://localhost:${PORT}`);
    iniciarConexaoTikTok();
});