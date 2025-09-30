require('dotenv').config();
const express = require("express");
const http = require("http");
const socketIo = require("socket.io");
const cors = require("cors");
const connectDB = require("./config/db");
const Poll = require("./models/Poll");
const { router: apiRoutes, pollHistory } = require("./routes/api");
const errorHandler = require("./middleware/errorHandler");

const app = express();
const server = http.createServer(app);

// Middleware
app.use(cors({
  origin: process.env.FRONTEND_URL || "*",
  credentials: true
}));
app.use(express.json());

// Connect to database
connectDB();

// Socket.IO setup with environment-based CORS
const io = socketIo(server, {
  cors: {
    origin: process.env.FRONTEND_URL || "*",
    methods: ["GET", "POST"],
    credentials: true
  },
});

// In-memory storage
let currentPoll = null;
let votes = {};
let participants = [];
let chatMessages = [];

// API Routes
app.get("/", (req, res) => {
  res.json({ 
    message: "Intervue Poll System API",
    status: "running",
    environment: process.env.NODE_ENV || "development"
  });
});

app.use("/", apiRoutes);

// Socket.IO events
io.on("connection", (socket) => {
  console.log("New client connected:", socket.id);

  socket.on("joinChat", ({ username }) => {
    if (username && !participants.includes(username)) {
      participants.push(username);
      io.emit("participantsUpdate", participants);
    }
  });

  socket.on("chatMessage", (message) => {
    chatMessages.push(message);
    io.emit("chatMessage", message);
  });

  socket.on("kickOut", (username) => {
    participants = participants.filter((p) => p !== username);
    io.emit("participantsUpdate", participants);
    io.emit("kickedOut", username);
  });

  socket.on("createPoll", async (pollData) => {
    const pollDocument = {
      question: pollData.question,
      options: pollData.options,
      timer: parseInt(pollData.timer),
      teacherUsername: pollData.teacherUsername,
      votes: {},
      createdAt: new Date(),
    };

    votes = {};

    if (Poll && require("mongoose").connection.readyState === 1) {
      try {
        const newPoll = new Poll(pollDocument);
        await newPoll.save();
        
        currentPoll = {
          _id: newPoll._id.toString(),
          ...pollDocument
        };
        
        console.log("Poll saved to database with ID:", currentPoll._id);
      } catch (error) {
        console.error("Error saving poll:", error);
        currentPoll = {
          _id: Date.now().toString(),
          ...pollDocument
        };
        pollHistory.push({ ...currentPoll });
      }
    } else {
      currentPoll = {
        _id: Date.now().toString(),
        ...pollDocument
      };
      pollHistory.push({ ...currentPoll });
    }

    io.emit("pollCreated", currentPoll);
    io.emit("pollResults", votes);
  });

  socket.on("submitAnswer", async ({ username, option, pollId }) => {
    if (!votes[option]) {
      votes[option] = 0;
    }
    votes[option]++;

    console.log("Vote received:", { username, option, pollId, currentVotes: votes });

    if (Poll && require("mongoose").connection.readyState === 1) {
      try {
        const updatedPoll = await Poll.findByIdAndUpdate(
          pollId,
          { $set: { votes: votes } },
          { new: true }
        );
        
        if (updatedPoll) {
          console.log("Poll votes updated in database:", updatedPoll.votes);
        }
      } catch (error) {
        console.error("Error updating poll votes:", error);
      }
    } else {
      const pollIndex = pollHistory.findIndex((p) => p._id === pollId);
      if (pollIndex !== -1) {
        pollHistory[pollIndex].votes = { ...votes };
      }
    }

    io.emit("pollResults", votes);
  });

  socket.on("disconnect", () => {
    console.log("Client disconnected:", socket.id);
  });
});

// Error handler
app.use(errorHandler);

// Start server
const PORT = process.env.PORT || 5000;
server.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
  console.log(`Environment: ${process.env.NODE_ENV || 'development'}`);
  console.log(`CORS origin: ${process.env.FRONTEND_URL || '*'}`);
});