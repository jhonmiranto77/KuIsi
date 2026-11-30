
const express = require("express");
const http = require("http");
const path = require("path");
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app);

const io = new Server(server, {
    cors: {
        origin: "*"
    },
    maxHttpBufferSize: 10 * 1024 * 1024,
    pingInterval: 25000,
    pingTimeout: 20000
});

// Menyajikan file CSS dan JavaScript
app.use(
    "/static",
    express.static(path.join(__dirname, "static"))
);

// Halaman utama KuIsi
app.get("/", (req, res) => {
    res.sendFile(
        path.join(__dirname, "templates", "index.html")
    );
});

// Penyimpanan ruangan selama server berjalan
const activeGames = new Map();

// Membuat PIN 4 digit yang unik
function generatePin() {
    let pin;

    do {
        pin = String(
            Math.floor(Math.random() * 10000)
        ).padStart(4, "0");
    } while (activeGames.has(pin));

    return pin;
}

// Koneksi pemain dan host
io.on("connection", (socket) => {
    console.log("Client terhubung:", socket.id);

    // HOST: Membuat ruangan
    socket.on("host_create_quiz", (data = {}) => {
        const maxPlayers = Number(data.max_players);

        if (
            !Number.isInteger(maxPlayers) ||
            maxPlayers < 1 ||
            maxPlayers > 36
        ) {
            socket.emit("error_msg", {
                message: "Batas pemain harus antara 1 sampai 36."
            });
            return;
        }

        if (!Array.isArray(data.questions) || data.questions.length === 0) {
            socket.emit("error_msg", {
                message: "Belum ada soal!"
            });
            return;
        }

        const pin = generatePin();

        const game = {
            hostSid: socket.id,
            title: data.title || "Kuis Tanpa Judul",
            timeLimit: Number(data.time_limit) || 20,
            maxPlayers: maxPlayers,
            questions: data.questions,
            players: new Map(),
            status: "WAITING"
        };

        activeGames.set(pin, game);

        socket.join(pin);

        socket.emit("quiz_created", {
            pin: pin
        });

        console.log("Ruangan dibuat:", pin);
    });

    // HOST: Memulai kuis
    socket.on("host_start_quiz", (data = {}) => {
        const pin = String(data.pin || "").trim();
        const game = activeGames.get(pin);

        if (!game || game.hostSid !== socket.id) {
            return;
        }

        game.status = "PLAYING";

        io.to(pin).emit("game_started", {
            title: game.title,
            time_limit: game.timeLimit,
            questions: game.questions
        });

        console.log("Kuis dimulai:", pin);
    });

    // PLAYER: Bergabung dengan PIN
    socket.on("player_join", (data = {}) => {
        let pin = String(data.pin || "").trim();
        const name = String(data.name || "").trim();

        // Menangani PIN yang kehilangan angka nol di depan
        if (/^\d{1,4}$/.test(pin)) {
            pin = pin.padStart(4, "0");
        }

        if (!pin || !name) {
            socket.emit("error_msg", {
                message: "PIN dan nama harus diisi!"
            });
            return;
        }

        const game = activeGames.get(pin);

        if (!game || game.status !== "WAITING") {
            socket.emit("error_msg", {
                message: "PIN tidak valid atau kuis sudah dimulai!"
            });
            return;
        }

        if (game.players.size >= game.maxPlayers) {
            socket.emit("error_msg", {
                message: `Ruangan sudah penuh (Maksimal ${game.maxPlayers} pemain)!`
            });
            return;
        }

        game.players.set(socket.id, {
            name: name,
            score: 0,
            done: false
        });

        socket.join(pin);

        socket.emit("join_success", {
            title: game.title
        });

        const playerNames = Array.from(
            game.players.values()
        ).map(player => player.name);

        io.to(pin).emit("lobby_update", {
            players: playerNames
        });

        console.log(`${name} bergabung ke ruangan ${pin}`);
    });

    // PLAYER: Memperbarui skor
    socket.on("player_update_score", (data = {}) => {
        const pin = String(data.pin || "").trim();
        const game = activeGames.get(pin);

        if (!game || !game.players.has(socket.id)) {
            return;
        }

        const player = game.players.get(socket.id);
        const addedScore = Number(data.added_score) || 0;

        player.score += addedScore;
        player.done = Boolean(data.is_done);

        const leaderboard = Array.from(
            game.players.values()
        ).sort((a, b) => b.score - a.score);

        io.to(pin).emit("live_leaderboard_update", {
            leaderboard: leaderboard
        });
    });

    // Menangani pemain atau host yang terputus
    socket.on("disconnect", () => {
        console.log("Client terputus:", socket.id);

        for (const [pin, game] of activeGames.entries()) {

            // Jika host terputus, akhiri ruangan
            if (game.hostSid === socket.id) {
                io.to(pin).emit("host_ended_session", {
                    message: "Host telah mengakhiri sesi."
                });

                activeGames.delete(pin);

                console.log("Ruangan dihapus:", pin);
                break;
            }

            // Jika pemain terputus
            if (game.players.has(socket.id)) {
                game.players.delete(socket.id);

                if (game.status === "WAITING") {
                    const playerNames = Array.from(
                        game.players.values()
                    ).map(player => player.name);

                    io.to(pin).emit("lobby_update", {
                        players: playerNames
                    });
                }

                break;
            }
        }
    });
});

// PORT diberikan otomatis oleh Enzonic
const PORT = Number(process.env.PORT) || 3000;

server.listen(PORT, "0.0.0.0", () => {
    console.log(`KuIsi berjalan pada port ${PORT}`);
});
