import { useAccelerometer } from "@/hooks/use-accelerometer";
import React, { useEffect, useRef, useState } from "react";
import {
  StyleSheet,
  Text,
  View,
  TouchableOpacity,
  LayoutChangeEvent,
  GestureResponderEvent,
  Platform,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

const BALL_SIZE = 32;
const COIN_SIZE = 24;
const HAZARD_SIZE = 28;

type GameState = "START" | "PLAYING" | "GAMEOVER" | "LEVELUP";

interface Hazard {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
}

export function TiltGame() {
  const insets = useSafeAreaInsets();
  
  // High-frequency sensor updates: 16ms (~60Hz)
  const { available, x, y, z } = useAccelerometer(16);

  // Core Game States
  const [gameState, setGameState] = useState<GameState>("START");
  const [score, setScore] = useState(0);
  const [highScore, setHighScore] = useState(0);
  const [level, setLevel] = useState(1);
  const [lives, setLives] = useState(3);
  const [combo, setCombo] = useState(0);
  const [sensitivity, setSensitivity] = useState(1.2); // Force multiplier
  const [showTelemetry, setShowTelemetry] = useState(false);
  const [calibration, setCalibration] = useState({ x: 0, y: 0 });
  const [dimensions, setDimensions] = useState({ width: 300, height: 400 });
  const [flash, setFlash] = useState<{ color: string; opacity: number } | null>(null);

  // References for Physics Loop (avoids stale closures & layout delays)
  const ballPosRef = useRef({ x: 134, y: 184 });
  const ballVelRef = useRef({ x: 0, y: 0 });
  const coinPosRef = useRef({ x: 100, y: 100 });
  const hazardsRef = useRef<Hazard[]>([]);
  const accelRef = useRef({ x: 0, y: 0 });
  const isInvincibleRef = useRef(false);
  const invincibleTimeRef = useRef(0);

  // Render synchronizer state to update React UI at 60fps
  const [renderPos, setRenderPos] = useState({
    ball: { x: 134, y: 184 },
    coin: { x: 100, y: 100 },
    hazards: [] as Hazard[],
  });

  // Dynamic boundary mapping
  const onLayoutPlayBox = (event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    setDimensions({ width, height });
    
    // Position ball in the middle on initial load
    if (gameState === "START") {
      const bx = width / 2 - BALL_SIZE / 2;
      const by = height / 2 - BALL_SIZE / 2;
      ballPosRef.current = { x: bx, y: by };
      setRenderPos((prev) => ({ ...prev, ball: { x: bx, y: by } }));
    }
  };

  // Sync accelerometer inputs to ref
  useEffect(() => {
    accelRef.current = { x, y };
  }, [x, y]);

  // Flash UI overlays (damage/collect feedback)
  const triggerFlash = (color: string) => {
    setFlash({ color, opacity: 0.35 });
    const timer = setTimeout(() => setFlash(null), 120);
    return () => clearTimeout(timer);
  };

  // Spawning mechanics
  const spawnCoin = () => {
    const margin = 20;
    const maxX = dimensions.width - COIN_SIZE - margin;
    const maxY = dimensions.height - COIN_SIZE - margin;

    let coinX = margin + Math.random() * (maxX - margin);
    let coinY = margin + Math.random() * (maxY - margin);

    // Keep trying until we are far from the ball and current hazards
    let tries = 0;
    const ball = ballPosRef.current;
    while (tries < 15) {
      const distToBall = Math.hypot(coinX - ball.x, coinY - ball.y);
      let farFromHazards = true;
      for (const h of hazardsRef.current) {
        if (Math.hypot(coinX - h.x, coinY - h.y) < 55) {
          farFromHazards = false;
          break;
        }
      }
      if (distToBall > 90 && farFromHazards) {
        break;
      }
      coinX = margin + Math.random() * (maxX - margin);
      coinY = margin + Math.random() * (maxY - margin);
      tries++;
    }

    coinPosRef.current = { x: coinX, y: coinY };
  };

  const spawnHazardsForLevel = (lvl: number) => {
    const count = Math.min(1 + lvl, 6); // Max out at 6 hazards
    const hazards: Hazard[] = [];

    for (let i = 0; i < count; i++) {
      // Level 1: Static only. Level 2+: Mix of static and moving.
      const isMoving = lvl > 1 && (i > 0 || lvl >= 3);
      const baseSpeed = 45 + lvl * 12;

      let hX = Math.random() * (dimensions.width - HAZARD_SIZE);
      let hY = Math.random() * (dimensions.height - HAZARD_SIZE);

      // Don't spawn on top of the player ball
      let tries = 0;
      while (
        tries < 15 &&
        Math.hypot(hX - ballPosRef.current.x, hY - ballPosRef.current.y) < 100
      ) {
        hX = Math.random() * (dimensions.width - HAZARD_SIZE);
        hY = Math.random() * (dimensions.height - HAZARD_SIZE);
        tries++;
      }

      const angle = Math.random() * Math.PI * 2;
      hazards.push({
        id: i,
        x: hX,
        y: hY,
        vx: isMoving ? Math.cos(angle) * baseSpeed : 0,
        vy: isMoving ? Math.sin(angle) * baseSpeed : 0,
        size: HAZARD_SIZE,
        color: isMoving ? "#f43f5e" : "#ef4444",
      });
    }
    hazardsRef.current = hazards;
  };

  // Start & Restart Trigger
  const handleStartGame = () => {
    setScore(0);
    setLives(3);
    setLevel(1);
    setCombo(0);

    const bx = dimensions.width / 2 - BALL_SIZE / 2;
    const by = dimensions.height / 2 - BALL_SIZE / 2;
    ballPosRef.current = { x: bx, y: by };
    ballVelRef.current = { x: 0, y: 0 };
    isInvincibleRef.current = false;
    invincibleTimeRef.current = 0;

    spawnCoin();
    spawnHazardsForLevel(1);
    setGameState("PLAYING");
  };

  // Calibration tool
  const handleCalibrate = () => {
    setCalibration({ x, y });
    // Visual flash showing calibration success
    triggerFlash("rgba(56, 189, 248, 0.2)");
  };

  // Drag & Move fallback for Emulator/Web environments without accelerometer
  const handleTouchMove = (event: GestureResponderEvent) => {
    if (gameState !== "PLAYING" || available === true) return;
    const { locationX, locationY } = event.nativeEvent;

    // Direct translation to ball center coordinates
    const targetX = Math.max(0, Math.min(dimensions.width - BALL_SIZE, locationX - BALL_SIZE / 2));
    const targetY = Math.max(0, Math.min(dimensions.height - BALL_SIZE, locationY - BALL_SIZE / 2));
    
    ballPosRef.current = { x: targetX, y: targetY };
    ballVelRef.current = { x: 0, y: 0 }; // reset velocity on drag
  };

  // Physics updates loop
  const updatePhysics = (dt: number) => {
    if (gameState !== "PLAYING") return;

    // 1. Calculate accelerations (mapping tilts to coordinate system)
    const rawX = accelRef.current.x;
    const rawY = accelRef.current.y;
    const cx = rawX - calibration.x;
    const cy = rawY - calibration.y;

    // Tilting rules:
    // Left/Right tilts X. Right is negative, Left is positive.
    // Forward/Backward tilts Y. Forward is negative, Backward is positive.
    // BASE_FORCE (1400) maps sensor g-values to pixel velocities
    const ax = -cx * sensitivity * 1400;
    const ay = cy * sensitivity * 1400;

    const vel = ballVelRef.current;
    
    // Euler integration for movement
    if (available === true) {
      vel.x += ax * dt;
      vel.y += ay * dt;

      // Damping / Friction coefficient
      const FRICTION = 2.4;
      vel.x *= 1 - FRICTION * dt;
      vel.y *= 1 - FRICTION * dt;

      // Position update
      const pos = ballPosRef.current;
      let newX = pos.x + vel.x * dt;
      let newY = pos.y + vel.y * dt;

      // Bouncing boundary collision mechanics
      const BOUNCE = 0.5;
      const maxX = dimensions.width - BALL_SIZE;
      const maxY = dimensions.height - BALL_SIZE;

      if (newX < 0) {
        newX = 0;
        vel.x = -vel.x * BOUNCE;
      } else if (newX > maxX) {
        newX = maxX;
        vel.x = -vel.x * BOUNCE;
      }

      if (newY < 0) {
        newY = 0;
        vel.y = -vel.y * BOUNCE;
      } else if (newY > maxY) {
        newY = maxY;
        vel.y = -vel.y * BOUNCE;
      }

      ballPosRef.current = { x: newX, y: newY };
      ballVelRef.current = vel;
    }

    // 2. Obstacle navigation and wall bounce
    const updatedHazards = hazardsRef.current.map((h) => {
      if (h.vx === 0 && h.vy === 0) return h; // Static obstacle

      let hX = h.x + h.vx * dt;
      let hY = h.y + h.vy * dt;

      const maxHX = dimensions.width - h.size;
      const maxHY = dimensions.height - h.size;

      if (hX < 0) {
        hX = 0;
        h.vx = -h.vx;
      } else if (hX > maxHX) {
        hX = maxHX;
        h.vx = -h.vx;
      }

      if (hY < 0) {
        hY = 0;
        h.vy = -h.vy;
      } else if (hY > maxHY) {
        hY = maxHY;
        h.vy = -h.vy;
      }

      return { ...h, x: hX, y: hY };
    });
    hazardsRef.current = updatedHazards;

    // 3. Collision calculations
    const ballPos = ballPosRef.current;
    const bcX = ballPos.x + BALL_SIZE / 2;
    const bcY = ballPos.y + BALL_SIZE / 2;

    // A. Coin Collision
    const ccX = coinPosRef.current.x + COIN_SIZE / 2;
    const ccY = coinPosRef.current.y + COIN_SIZE / 2;
    const distToCoin = Math.hypot(bcX - ccX, bcY - ccY);
    const coinCollisionThreshold = (BALL_SIZE + COIN_SIZE) / 2;

    if (distToCoin < coinCollisionThreshold) {
      triggerFlash("rgba(34, 211, 238, 0.25)");
      
      const newCombo = combo + 1;
      setCombo(newCombo);
      
      const points = 10 * newCombo;
      setScore((s) => {
        const nextScore = s + points;
        if (nextScore > highScore) setHighScore(nextScore);
        return nextScore;
      });

      spawnCoin();

      // Check level-up sequence every 5 coins
      if (newCombo % 5 === 0) {
        setLevel((currentLevel) => {
          const nextLvl = currentLevel + 1;
          setGameState("LEVELUP");
          
          setTimeout(() => {
            spawnHazardsForLevel(nextLvl);
            setGameState("PLAYING");
          }, 1400);

          return nextLvl;
        });
      }
    }

    // B. Hazard Collision & Invincibility management
    if (isInvincibleRef.current) {
      invincibleTimeRef.current -= dt;
      if (invincibleTimeRef.current <= 0) {
        isInvincibleRef.current = false;
      }
    } else {
      for (const h of updatedHazards) {
        const hcX = h.x + h.size / 2;
        const hcY = h.y + h.size / 2;
        const distToHazard = Math.hypot(bcX - hcX, bcY - hcY);
        // Slightly forgiving hitboxes (radius subtractor)
        const hazardCollisionThreshold = (BALL_SIZE + h.size) / 2 - 2;

        if (distToHazard < hazardCollisionThreshold) {
          triggerFlash("rgba(239, 68, 68, 0.4)");
          setCombo(0); // Combo reset

          isInvincibleRef.current = true;
          invincibleTimeRef.current = 1.6; // 1.6 seconds i-frames

          setLives((currentLives) => {
            const nextLives = currentLives - 1;
            if (nextLives <= 0) {
              setGameState("GAMEOVER");
            }
            return nextLives;
          });

          // Knockback effect away from hazard center
          const dx = bcX - hcX;
          const dy = bcY - hcY;
          const dist = Math.hypot(dx, dy) || 1;
          
          vel.x = (dx / dist) * 380;
          vel.y = (dy / dist) * 380;
          ballVelRef.current = vel;
          break;
        }
      }
    }
  };

  // 60FPS Game loop hook
  useEffect(() => {
    if (gameState !== "PLAYING") return;

    let animId: number;
    let lastTime = Date.now();

    const gameFrame = () => {
      const now = Date.now();
      const dt = Math.min((now - lastTime) / 1000, 0.1); // Cap to prevent jumps during rendering lag
      lastTime = now;

      updatePhysics(dt);

      setRenderPos({
        ball: { ...ballPosRef.current },
        coin: { ...coinPosRef.current },
        hazards: [...hazardsRef.current],
      });

      animId = requestAnimationFrame(gameFrame);
    };

    animId = requestAnimationFrame(gameFrame);
    return () => cancelAnimationFrame(animId);
  }, [gameState, dimensions, sensitivity, calibration, combo]);

  // Keyboard controls for Web
  useEffect(() => {
    if (Platform.OS !== "web" || gameState !== "PLAYING") return;

    const handleKeyDown = (e: KeyboardEvent) => {
      const step = 16;
      const pos = ballPosRef.current;
      let dx = 0;
      let dy = 0;

      if (e.key === "ArrowLeft" || e.key === "a" || e.key === "A") dx = -step;
      if (e.key === "ArrowRight" || e.key === "d" || e.key === "D") dx = step;
      if (e.key === "ArrowUp" || e.key === "w" || e.key === "W") dy = -step;
      if (e.key === "ArrowDown" || e.key === "s" || e.key === "S") dy = step;

      if (dx !== 0 || dy !== 0) {
        ballPosRef.current = {
          x: Math.max(0, Math.min(dimensions.width - BALL_SIZE, pos.x + dx)),
          y: Math.max(0, Math.min(dimensions.height - BALL_SIZE, pos.y + dy)),
        };
        ballVelRef.current = { x: 0, y: 0 };
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [gameState, dimensions]);

  // Invincibility flickering effect
  const isInvincible = isInvincibleRef.current;
  const ballOpacity = isInvincible
    ? Math.floor(Date.now() / 90) % 2 === 0
      ? 0.25
      : 0.85
    : 1;

  // Sensitivity settings
  const sensitivitySettings = [
    { label: "Slow", value: 0.7 },
    { label: "Mid", value: 1.2 },
    { label: "Fast", value: 1.8 },
    { label: "Insane", value: 2.5 },
  ];

  return (
    <View style={[styles.screen, { paddingTop: insets.top + 10 }]}>
      {/* Title Header */}
      <View style={styles.header}>
        <Text style={styles.title}>TILT ARCADE</Text>
        <Text style={styles.subtitle}>
          Tilt to navigate. Avoid red hazards, gather blue energy.
        </Text>
      </View>

      {/* Glassmorphic Stats HUD */}
      <View style={styles.hud}>
        <View style={styles.hudCol}>
          <Text style={styles.hudLabel}>SCORE</Text>
          <Text style={styles.hudValue}>{score}</Text>
        </View>
        <View style={styles.hudCol}>
          <Text style={styles.hudLabel}>LEVEL</Text>
          <Text style={styles.hudValue}>Lvl {level}</Text>
        </View>
        <View style={styles.hudCol}>
          <Text style={styles.hudLabel}>LIVES</Text>
          <Text style={styles.hudValue}>
            {lives > 0 ? "❤️".repeat(lives) : "💀"}
          </Text>
        </View>
        <View style={styles.hudCol}>
          <Text style={styles.hudLabel}>BEST</Text>
          <Text style={[styles.hudValue, { color: "#22d3ee" }]}>{highScore}</Text>
        </View>
      </View>

      {/* Combo Indicator */}
      {combo > 1 && (
        <View style={styles.comboBadge}>
          <Text style={styles.comboText}>🔥 x{combo} Combo multiplier!</Text>
        </View>
      )}

      {/* Play Arena Box */}
      <View
        style={[
          styles.playBox,
          gameState === "PLAYING" && styles.playBoxActive,
        ]}
        onLayout={onLayoutPlayBox}
        onTouchMove={handleTouchMove}
      >
        {/* Render Ball */}
        <View
          pointerEvents="none"
          style={[
            styles.ball,
            {
              left: renderPos.ball.x,
              top: renderPos.ball.y,
              opacity: ballOpacity,
              borderColor: isInvincible ? "#ef4444" : "#ffffff",
            },
          ]}
        />

        {/* Render Coin (Active energy core) */}
        {gameState === "PLAYING" && (
          <View
            pointerEvents="none"
            style={[
              styles.coin,
              {
                left: renderPos.coin.x,
                top: renderPos.coin.y,
              },
            ]}
          >
            <View style={styles.coinInner} />
          </View>
        )}

        {/* Render Dynamic Hazards */}
        {gameState === "PLAYING" &&
          renderPos.hazards.map((h) => (
            <View
              key={h.id}
              pointerEvents="none"
              style={[
                styles.hazard,
                {
                  left: h.x,
                  top: h.y,
                  width: h.size,
                  height: h.size,
                  borderRadius: h.size / 2,
                  backgroundColor: h.color,
                },
              ]}
            >
              <Text style={styles.hazardIcon}>⚡</Text>
            </View>
          ))}

        {/* Feedback visual screen flashes */}
        {flash && (
          <View
            pointerEvents="none"
            style={[
              StyleSheet.absoluteFillObject,
              { backgroundColor: flash.color, opacity: flash.opacity },
            ]}
          />
        )}

        {/* Game Start/Reset Overlay Screens */}
        {gameState === "START" && (
          <View style={styles.overlay}>
            <Text style={styles.overlayTitle}>READY PLAYER ONE</Text>
            <Text style={styles.overlayText}>
              Hold your phone comfortable and tap calibrate, then start!
            </Text>
            
            {available === false && (
              <Text style={styles.fallbackNotice}>
                ⚠️ Accelerometer not available. Touch & drag the ball to play (or use WASD on web).
              </Text>
            )}

            <TouchableOpacity style={styles.startButton} onPress={handleStartGame}>
              <Text style={styles.startButtonText}>LAUNCH GAME</Text>
            </TouchableOpacity>
          </View>
        )}

        {gameState === "LEVELUP" && (
          <View style={[styles.overlay, styles.overlayLevelUp]}>
            <Text style={styles.levelUpTitle}>LEVEL UP!</Text>
            <Text style={styles.levelUpSub}>Entering Level {level}</Text>
            <Text style={styles.levelUpHint}>Adding faster, moving hazards...</Text>
          </View>
        )}

        {gameState === "GAMEOVER" && (
          <View style={styles.overlay}>
            <Text style={[styles.overlayTitle, { color: "#ef4444" }]}>
              GAME OVER
            </Text>
            <Text style={styles.overlayText}>
              You achieved a score of {score} points and reached Level {level}.
            </Text>
            <TouchableOpacity style={styles.startButton} onPress={handleStartGame}>
              <Text style={styles.startButtonText}>PLAY AGAIN</Text>
            </TouchableOpacity>
          </View>
        )}
      </View>

      {/* Control Utility Panel */}
      <View style={styles.controlPanel}>
        {available === true && (
          <TouchableOpacity style={styles.calibrateBtn} onPress={handleCalibrate}>
            <Text style={styles.calibrateBtnText}>🎯 Calibrate Center</Text>
          </TouchableOpacity>
        )}

        <View style={styles.sensContainer}>
          <Text style={styles.sensLabel}>Sensitivity:</Text>
          <View style={styles.sensGroup}>
            {sensitivitySettings.map((s) => (
              <TouchableOpacity
                key={s.value}
                style={[
                  styles.sensBtn,
                  sensitivity === s.value && styles.sensBtnActive,
                ]}
                onPress={() => setSensitivity(s.value)}
              >
                <Text
                  style={[
                    styles.sensBtnText,
                    sensitivity === s.value && styles.sensBtnTextActive,
                  ]}
                >
                  {s.label}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>

        <TouchableOpacity
          style={styles.telemetryToggle}
          onPress={() => setShowTelemetry(!showTelemetry)}
        >
          <Text style={styles.telemetryToggleText}>
            {showTelemetry ? "Hide System Telemetry" : "Show System Telemetry"}
          </Text>
        </TouchableOpacity>
      </View>

      {/* Telemetry Console (Cool visual addition) */}
      {showTelemetry && (
        <View style={styles.telemetryBox}>
          <Text style={styles.telemetryTitle}>Telemetry HUD</Text>
          <Text style={styles.telemetryLine}>
            Sensor State: {available ? "ONLINE (60Hz)" : "OFFLINE (Direct Touch / Keyboard)"}
          </Text>
          <Text style={styles.telemetryLine}>
            Sensor X: {x.toFixed(3)} | Calibrated X: {(x - calibration.x).toFixed(3)}
          </Text>
          <Text style={styles.telemetryLine}>
            Sensor Y: {y.toFixed(3)} | Calibrated Y: {(y - calibration.y).toFixed(3)}
          </Text>
          <Text style={styles.telemetryLine}>
            Ref Force Y/X: {- (y - calibration.y).toFixed(2)} / {(x - calibration.x).toFixed(2)}
          </Text>
          <Text style={styles.telemetryLine}>
            Velocity: vx: {ballVelRef.current.x.toFixed(0)} | vy: {ballVelRef.current.y.toFixed(0)}
          </Text>
          <Text style={styles.telemetryLine}>
            Calibration Offsets: cx: {calibration.x.toFixed(3)} | cy: {calibration.y.toFixed(3)}
          </Text>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: "#0b1220",
    paddingHorizontal: 16,
    paddingBottom: 16,
  },
  header: {
    marginBottom: 10,
  },
  title: {
    color: "#f8fafc",
    fontSize: 26,
    fontWeight: "800",
    letterSpacing: 1.5,
    textShadowColor: "rgba(34, 211, 238, 0.4)",
    textShadowOffset: { width: 0, height: 0 },
    textShadowRadius: 6,
  },
  subtitle: {
    color: "#64748b",
    fontSize: 12,
    marginTop: 4,
    lineHeight: 16,
  },
  hud: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    backgroundColor: "rgba(30, 41, 59, 0.55)",
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.08)",
    borderRadius: 12,
    padding: 10,
    marginTop: 4,
  },
  hudCol: {
    alignItems: "center",
    flex: 1,
  },
  hudLabel: {
    color: "#64748b",
    fontSize: 10,
    fontWeight: "700",
    letterSpacing: 1,
    marginBottom: 3,
  },
  hudValue: {
    color: "#fbbf24",
    fontSize: 16,
    fontWeight: "800",
  },
  comboBadge: {
    alignSelf: "center",
    backgroundColor: "rgba(251, 191, 36, 0.15)",
    borderWidth: 1,
    borderColor: "rgba(251, 191, 36, 0.3)",
    paddingVertical: 3,
    paddingHorizontal: 10,
    borderRadius: 20,
    marginTop: 8,
  },
  comboText: {
    color: "#fbbf24",
    fontSize: 11,
    fontWeight: "700",
  },
  playBox: {
    flex: 1,
    marginTop: 12,
    borderRadius: 18,
    borderWidth: 2,
    borderColor: "#1e293b",
    backgroundColor: "#020617",
    overflow: "hidden",
    position: "relative",
  },
  playBoxActive: {
    borderColor: "#0891b2",
    shadowColor: "#0891b2",
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.15,
    shadowRadius: 10,
  },
  ball: {
    position: "absolute",
    width: BALL_SIZE,
    height: BALL_SIZE,
    borderRadius: BALL_SIZE / 2,
    backgroundColor: "#22d3ee",
    borderWidth: 2,
    shadowColor: "#22d3ee",
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.85,
    shadowRadius: 10,
    elevation: 6,
  },
  coin: {
    position: "absolute",
    width: COIN_SIZE,
    height: COIN_SIZE,
    borderRadius: COIN_SIZE / 2,
    backgroundColor: "rgba(245, 158, 11, 0.2)",
    borderWidth: 2,
    borderColor: "#fbbf24",
    justifyContent: "center",
    alignItems: "center",
    shadowColor: "#fbbf24",
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.9,
    shadowRadius: 8,
    elevation: 5,
  },
  coinInner: {
    width: COIN_SIZE / 2,
    height: COIN_SIZE / 2,
    borderRadius: COIN_SIZE / 4,
    backgroundColor: "#fbbf24",
  },
  hazard: {
    position: "absolute",
    justifyContent: "center",
    alignItems: "center",
    borderWidth: 1.5,
    borderColor: "#ffffff80",
    shadowColor: "#ef4444",
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.8,
    shadowRadius: 8,
    elevation: 4,
  },
  hazardIcon: {
    color: "#ffffff",
    fontSize: 12,
    fontWeight: "bold",
  },
  overlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "rgba(15, 23, 42, 0.85)",
    justifyContent: "center",
    alignItems: "center",
    padding: 24,
    zIndex: 10,
  },
  overlayLevelUp: {
    backgroundColor: "rgba(15, 23, 42, 0.9)",
  },
  overlayTitle: {
    color: "#22d3ee",
    fontSize: 22,
    fontWeight: "800",
    letterSpacing: 2,
    marginBottom: 8,
    textAlign: "center",
  },
  overlayText: {
    color: "#94a3b8",
    fontSize: 13,
    textAlign: "center",
    lineHeight: 18,
    marginBottom: 20,
  },
  fallbackNotice: {
    color: "#f59e0b",
    fontSize: 11,
    textAlign: "center",
    backgroundColor: "rgba(245, 158, 11, 0.1)",
    borderWidth: 1,
    borderColor: "rgba(245, 158, 11, 0.25)",
    padding: 8,
    borderRadius: 8,
    marginBottom: 20,
    lineHeight: 16,
  },
  startButton: {
    backgroundColor: "#0891b2",
    borderColor: "#22d3ee",
    borderWidth: 1.5,
    paddingVertical: 12,
    paddingHorizontal: 26,
    borderRadius: 24,
    shadowColor: "#22d3ee",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 6,
    elevation: 4,
  },
  startButtonText: {
    color: "#ffffff",
    fontSize: 14,
    fontWeight: "800",
    letterSpacing: 1.5,
  },
  levelUpTitle: {
    color: "#10b981",
    fontSize: 32,
    fontWeight: "900",
    letterSpacing: 3,
    textShadowColor: "rgba(16, 185, 129, 0.4)",
    textShadowOffset: { width: 0, height: 0 },
    textShadowRadius: 8,
  },
  levelUpSub: {
    color: "#e2e8f0",
    fontSize: 18,
    fontWeight: "700",
    marginTop: 6,
  },
  levelUpHint: {
    color: "#64748b",
    fontSize: 12,
    marginTop: 16,
  },
  controlPanel: {
    marginTop: 12,
    backgroundColor: "rgba(30, 41, 59, 0.35)",
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.05)",
    borderRadius: 14,
    padding: 12,
  },
  calibrateBtn: {
    backgroundColor: "#1e293b",
    borderWidth: 1,
    borderColor: "#334155",
    paddingVertical: 10,
    borderRadius: 10,
    alignItems: "center",
    marginBottom: 10,
  },
  calibrateBtnText: {
    color: "#38bdf8",
    fontSize: 13,
    fontWeight: "700",
  },
  sensContainer: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 6,
  },
  sensLabel: {
    color: "#94a3b8",
    fontSize: 12,
    fontWeight: "700",
  },
  sensGroup: {
    flexDirection: "row",
    backgroundColor: "#0f172a",
    borderRadius: 8,
    padding: 2,
    borderWidth: 1,
    borderColor: "#1e293b",
  },
  sensBtn: {
    paddingVertical: 5,
    paddingHorizontal: 10,
    borderRadius: 6,
  },
  sensBtnActive: {
    backgroundColor: "#0891b2",
  },
  sensBtnText: {
    color: "#64748b",
    fontSize: 11,
    fontWeight: "700",
  },
  sensBtnTextActive: {
    color: "#ffffff",
  },
  telemetryToggle: {
    alignItems: "center",
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: "rgba(255, 255, 255, 0.05)",
    marginTop: 6,
  },
  telemetryToggleText: {
    color: "#475569",
    fontSize: 11,
    fontWeight: "600",
  },
  telemetryBox: {
    marginTop: 8,
    padding: 10,
    borderRadius: 8,
    backgroundColor: "#020617",
    borderWidth: 1,
    borderColor: "#334155",
  },
  telemetryTitle: {
    color: "#10b981",
    fontSize: 11,
    fontWeight: "800",
    marginBottom: 4,
    letterSpacing: 0.5,
  },
  telemetryLine: {
    color: "#34d399",
    fontSize: 10,
    fontFamily: Platform.OS === "ios" ? "Courier New" : "monospace",
    lineHeight: 14,
  },
});