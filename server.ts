import express from "express";
import path from "path";
import fs from "fs";
import 'dotenv/config';
import { initializeApp, applicationDefault } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { getAuth } from 'firebase-admin/auth';
import { createServer as createViteServer } from "vite";
import { generatePuzzlesForDate, generateQuizForCategory } from "./src/server/generator";

const app = express();
const PORT = process.env.PORT ? parseInt(process.env.PORT) : 3000;

app.use(express.json());

// Load Firebase Config
let firebaseConfig: any = {};
try {
  const configPath = path.join(process.cwd(), "firebase-applet-config.json");
  if (fs.existsSync(configPath)) {
    firebaseConfig = JSON.parse(fs.readFileSync(configPath, "utf8"));
  }
} catch (e) {
  console.error("Failed to load firebase config on server:", e);
}

// Initialize Firebase client on server-side
const firebaseApp = initializeApp({credential:applicationDefault(),projectId:firebaseConfig.projectId});
const db = getFirestore(firebaseApp, firebaseConfig.firestoreDatabaseId || '(default)');
const doc = (_db:any, col:string,id:string)=>db.collection(col).doc(id);
const getDoc = (ref:any)=>ref.get();
const setDoc = (ref:any,data:any)=>ref.set(data);
const updateDoc = (ref:any,data:any)=>ref.update(data);
const deleteDoc = (ref:any)=>ref.delete();
app.use(async (req,res,next)=>{
 if (!(req.path.startsWith('/api/admin/') || req.path==='/api/generate')) return next();
 try {const token=await getAuth(firebaseApp).verifyIdToken((req.headers.authorization||'').replace(/^Bearer /,''));const user=await db.collection('users').doc(token.uid).get();if(user.data()?.isAdmin!==true){res.status(403).json({error:'Administrator required'});return;}next();}catch{res.status(401).json({error:'Sign in required'});}
});
// Serialization and Deserialization helpers to bypass Firestore nested array limitation
function serializeDailyPuzzle(puzzle: any): any {
  if (!puzzle) return puzzle;
  const serialized = JSON.parse(JSON.stringify(puzzle));
  if (serialized.strands) {
    if (serialized.strands.grid) {
      serialized.strands.grid = JSON.stringify(serialized.strands.grid);
    }
    if (serialized.strands.spangram && serialized.strands.spangram.path) {
      serialized.strands.spangram.path = JSON.stringify(serialized.strands.spangram.path);
    }
    if (Array.isArray(serialized.strands.themeWords)) {
      serialized.strands.themeWords = serialized.strands.themeWords.map((tw: any) => {
        if (tw && tw.path) {
          tw.path = JSON.stringify(tw.path);
        }
        return tw;
      });
    }
  }
  return serialized;
}

function deserializeDailyPuzzle(puzzle: any): any {
  if (!puzzle) return puzzle;
  const deserialized = { ...puzzle };
  if (deserialized.strands) {
    deserialized.strands = { ...deserialized.strands };
    try {
      if (typeof deserialized.strands.grid === "string") {
        deserialized.strands.grid = JSON.parse(deserialized.strands.grid);
      }
    } catch (e) {
      console.error("Error parsing strands.grid:", e);
    }
    try {
      if (deserialized.strands.spangram) {
        deserialized.strands.spangram = { ...deserialized.strands.spangram };
        if (typeof deserialized.strands.spangram.path === "string") {
          deserialized.strands.spangram.path = JSON.parse(deserialized.strands.spangram.path);
        }
      }
    } catch (e) {
      console.error("Error parsing strands.spangram.path:", e);
    }
    if (Array.isArray(deserialized.strands.themeWords)) {
      deserialized.strands.themeWords = deserialized.strands.themeWords.map((tw: any) => {
        const newTw = { ...tw };
        try {
          if (typeof newTw.path === "string") {
            newTw.path = JSON.parse(newTw.path);
          }
        } catch (e) {
          console.error("Error parsing strands themeWord path:", e);
        }
        return newTw;
      });
    }
  }
  return deserialized;
}

// ---------------------- API ROUTES ----------------------

// Get puzzle for a specific date (or today)
app.get("/api/puzzle", async (req, res) => {
  try {
    const dateQuery = req.query.date as string;
    if (!dateQuery) {
      return res.status(400).json({ error: "Date parameter is required" });
    }

    let docSnap: any = null;
    try {
      const docRef = doc(db, "daily_puzzles", dateQuery);
      docSnap = await getDoc(docRef);
    } catch (dbReadError: any) {
      console.warn(`Firestore read failed for date ${dateQuery}:`, dbReadError.message);
    }

    if (docSnap && docSnap.exists) {
      return res.json(deserializeDailyPuzzle(docSnap.data()));
    }

    // Puzzle doesn't exist or database offline, generate on-the-fly!
    console.log(`Puzzle for ${dateQuery} not found in cache. Triggering on-demand generation...`);
    const newPuzzle = await generatePuzzlesForDate(dateQuery);
    
    // Auto-approve on-the-fly generated puzzles so players can play immediately
    newPuzzle.approvedByAdmin = true;
    newPuzzle.publishedAt = new Date().toISOString();

    // Safely attempt to write to Firestore, but proceed anyway if it fails
    try {
      const docRef = doc(db, "daily_puzzles", dateQuery);
      await setDoc(docRef, serializeDailyPuzzle(newPuzzle));
      console.log(`Successfully persisted generated puzzle for ${dateQuery} in Firestore.`);
    } catch (dbWriteError: any) {
      console.warn(`Failed to persist generated puzzle for ${dateQuery} in Firestore:`, dbWriteError.message);
    }

    return res.json(newPuzzle);
  } catch (error: any) {
    console.error("Error in GET /api/puzzle:", error);
    return res.status(500).json({ error: error.message });
  }
});

// GET /api/quiz for category-specific questions
app.get("/api/quiz", async (req, res) => {
  try {
    const category = req.query.category as string;
    const seed = (req.query.seed || req.query.t || "") as string;
    if (!category) {
      return res.status(400).json({ error: "Category parameter is required" });
    }

    console.log(`Generating fresh quiz questions for category: ${category} with seed: ${seed}`);
    const questions = await generateQuizForCategory(category, seed);

    return res.json({ questions });
  } catch (error: any) {
    console.error("Error in GET /api/quiz:", error);
    return res.status(500).json({ error: error.message });
  }
});

// Admin-triggered puzzle generation
app.post("/api/generate", async (req, res) => {
  try {
    const { date, autoApprove, seed } = req.body;
    if (!date) {
      return res.status(400).json({ error: "Date is required" });
    }

    console.log(`Admin requested generation for ${date} with seed ${seed}...`);
    const newPuzzle = await generatePuzzlesForDate(date, seed);
    
    if (autoApprove) {
      newPuzzle.approvedByAdmin = true;
      newPuzzle.publishedAt = new Date().toISOString();
    }

    await setDoc(doc(db, "daily_puzzles", date), serializeDailyPuzzle(newPuzzle));
    return res.json({ success: true, puzzle: newPuzzle });
  } catch (error: any) {
    console.error("Error in POST /api/generate:", error);
    return res.status(500).json({ error: error.message });
  }
});

// Admin approve puzzle
app.post("/api/admin/approve", async (req, res) => {
  try {
    const { date, approved } = req.body;
    if (!date) {
      return res.status(400).json({ error: "Date is required" });
    }

    const docRef = doc(db, "daily_puzzles", date);
    const docSnap = await getDoc(docRef);

    if (!docSnap.exists) {
      return res.status(404).json({ error: "Puzzle not found" });
    }

    const updateData: any = { approvedByAdmin: !!approved };
    if (approved) {
      updateData.publishedAt = new Date().toISOString();
    }

    await updateDoc(docRef, updateData);
    return res.json({ success: true, approved: !!approved });
  } catch (error: any) {
    console.error("Error in POST /api/admin/approve:", error);
    return res.status(500).json({ error: error.message });
  }
});

// Get all puzzles for admin management
app.get("/api/admin/puzzles", async (req, res) => {
  try {
    const snapshot = await db.collection("daily_puzzles").orderBy("date", "desc").limit(15).get();
    const puzzles: any[] = [];
    snapshot.forEach(doc => {
      puzzles.push(deserializeDailyPuzzle(doc.data()));
    });
    return res.json({ puzzles });
  } catch (error: any) {
    console.error("Error in GET /api/admin/puzzles:", error);
    return res.status(500).json({ error: error.message });
  }
});

// Admin delete puzzle
app.post("/api/admin/delete", async (req, res) => {
  try {
    const { date } = req.body;
    if (!date) {
      return res.status(400).json({ error: "Date is required" });
    }

    await deleteDoc(doc(db, "daily_puzzles", date));
    return res.json({ success: true });
  } catch (error: any) {
    console.error("Error in POST /api/admin/delete:", error);
    return res.status(500).json({ error: error.message });
  }
});

// ---------------------- VITE & STATIC FILES ----------------------

async function startServer() {
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`LitGames Server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
