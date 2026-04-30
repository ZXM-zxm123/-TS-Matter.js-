import Matter from 'matter-js';

const {
  Engine,
  Render,
  Runner,
  Bodies,
  World,
  Events,
  Composite,
  Body
} = Matter;

interface Theme {
  name: string;
  blockFill: string;
  blockStroke: string;
  platformFill: string;
  platformStroke: string;
  background: string;
}

const themes: Record<string, Theme> = {
  wood: {
    name: '木质',
    blockFill: '#8B4513',
    blockStroke: '#654321',
    platformFill: '#654321',
    platformStroke: '#4a2c17',
    background: '#f5f5dc'
  },
  metal: {
    name: '金属',
    blockFill: '#7f8c8d',
    blockStroke: '#34495e',
    platformFill: '#34495e',
    platformStroke: '#2c3e50',
    background: '#ecf0f1'
  }
};

interface GameState {
  score: number;
  highScore: number;
  stackHeight: number;
  combo: number;
  isGameOver: boolean;
  isStabilizing: boolean;
  currentTheme: string;
  blocks: Matter.Body[];
  platform: Matter.Body | null;
  stabilizationStartTime: number | null;
  lastBlockHeight: number;
  lastBlockPlaceTime: number | null;
}

class BalanceStackGame {
  private engine: Matter.Engine;
  private render: Matter.Render;
  private runner: Matter.Runner;
  private canvas: HTMLCanvasElement;
  private world: Matter.World;

  private state: GameState;

  private readonly CANVAS_WIDTH = 800;
  private readonly CANVAS_HEIGHT = 600;
  private readonly PLATFORM_Y = 550;
  private readonly PLATFORM_WIDTH = 400;
  private readonly PLATFORM_HEIGHT = 50;
  private readonly BLOCK_HEIGHT = 20;
  private readonly STABILIZATION_TIME = 1000;
  private readonly GRACE_PERIOD = 1500;
  private readonly MAX_TILT_ANGLE = Math.PI / 9;
  private readonly MAX_OFFSET_FROM_CENTER = 250;
  private readonly GRAVITY = 1;
  private readonly FRICTION = 0.8;
  private readonly RESTITUTION = 0.05;
  private readonly LINEAR_DAMPING = 0.15;
  private readonly ANGULAR_DAMPING = 0.15;
  private readonly SLEEP_VELOCITY_THRESHOLD = 0.05;
  private readonly SLEEP_ANGULAR_VELOCITY_THRESHOLD = 0.02;

  constructor() {
    this.canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
    
    this.state = {
      score: 0,
      highScore: this.loadHighScore(),
      stackHeight: 0,
      combo: 0,
      isGameOver: false,
      isStabilizing: false,
      currentTheme: 'wood',
      blocks: [],
      platform: null,
      stabilizationStartTime: null,
      lastBlockHeight: 0,
      lastBlockPlaceTime: null
    };

    this.engine = Engine.create({
      gravity: {
        x: 0,
        y: this.GRAVITY,
        scale: 0.001
      }
    });

    this.render = Render.create({
      canvas: this.canvas,
      engine: this.engine,
      options: {
        width: this.CANVAS_WIDTH,
        height: this.CANVAS_HEIGHT,
        wireframes: false,
        background: themes[this.state.currentTheme].background,
        pixelRatio: window.devicePixelRatio
      }
    });

    this.world = this.engine.world;
    this.runner = Runner.create();

    this.init();
  }

  private loadHighScore(): number {
    const saved = localStorage.getItem('balanceStackHighScore');
    return saved ? parseInt(saved, 10) : 0;
  }

  private saveHighScore(): void {
    if (this.state.score > this.state.highScore) {
      this.state.highScore = this.state.score;
      localStorage.setItem('balanceStackHighScore', this.state.highScore.toString());
    }
  }

  private init(): void {
    this.createPlatform();
    this.createBoundaries();
    this.setupEventListeners();
    this.updateUI();

    Render.run(this.render);
    Runner.run(this.runner, this.engine);

    Events.on(this.engine, 'afterUpdate', () => this.checkGameState());
  }

  private createPlatform(): void {
    const theme = themes[this.state.currentTheme];
    this.state.platform = Bodies.rectangle(
      this.CANVAS_WIDTH / 2,
      this.PLATFORM_Y,
      this.PLATFORM_WIDTH,
      this.PLATFORM_HEIGHT,
      {
        isStatic: true,
        label: 'platform',
        render: {
          fillStyle: theme.platformFill,
          strokeStyle: theme.platformStroke,
          lineWidth: 3
        },
        friction: this.FRICTION,
        frictionStatic: 1.0,
        restitution: this.RESTITUTION
      }
    );

    World.add(this.world, this.state.platform);
  }

  private createBoundaries(): void {
    const wallOptions = {
      isStatic: true,
      render: {
        visible: false
      }
    };

    const leftWall = Bodies.rectangle(-50, this.CANVAS_HEIGHT / 2, 100, this.CANVAS_HEIGHT, wallOptions);
    const rightWall = Bodies.rectangle(this.CANVAS_WIDTH + 50, this.CANVAS_HEIGHT / 2, 100, this.CANVAS_HEIGHT, wallOptions);
    const bottomWall = Bodies.rectangle(this.CANVAS_WIDTH / 2, this.CANVAS_HEIGHT + 100, this.CANVAS_WIDTH, 100, wallOptions);

    World.add(this.world, [leftWall, rightWall, bottomWall]);
  }

  private createBlock(x: number): void {
    if (this.state.isGameOver || this.state.isStabilizing) return;

    const width = this.randomInt(40, 80);
    const theme = themes[this.state.currentTheme];
    const y = -this.BLOCK_HEIGHT;

    const block = Bodies.rectangle(x, y, width, this.BLOCK_HEIGHT, {
      label: 'block',
      render: {
        fillStyle: theme.blockFill,
        strokeStyle: theme.blockStroke,
        lineWidth: 2
      },
      friction: this.FRICTION,
      frictionStatic: 1.0,
      frictionAir: this.LINEAR_DAMPING,
      restitution: this.RESTITUTION,
      density: 0.002,
      sleepThreshold: 60
    });

    this.state.blocks.push(block);
    World.add(this.world, block);
    this.state.isStabilizing = true;
    this.state.stabilizationStartTime = null;
    this.state.lastBlockPlaceTime = Date.now();
  }

  private randomInt(min: number, max: number): number {
    return Math.floor(Math.random() * (max - min + 1)) + min;
  }

  private checkGameState(): void {
    if (this.state.isGameOver) return;

    const isInGracePeriod = this.state.lastBlockPlaceTime !== null && 
                           Date.now() - this.state.lastBlockPlaceTime < this.GRACE_PERIOD;

    for (const block of this.state.blocks) {
      if (this.isBlockFallen(block)) {
        this.gameOver();
        return;
      }
    }

    if (!isInGracePeriod) {
      if (this.shouldGameOver()) {
        this.gameOver();
        return;
      }
    }

    if (this.state.isStabilizing) {
      if (this.areBlocksStable()) {
        if (this.state.stabilizationStartTime === null) {
          this.state.stabilizationStartTime = Date.now();
        } else if (Date.now() - this.state.stabilizationStartTime >= this.STABILIZATION_TIME) {
          this.stabilizationComplete();
        }
      } else {
        this.state.stabilizationStartTime = null;
      }
    }
  }

  private isBlockFallen(block: Matter.Body): boolean {
    return block.position.y > this.CANVAS_HEIGHT + 100;
  }

  private isBlockOverTilted(block: Matter.Body): boolean {
    const normalizedAngle = this.normalizeAngle(block.angle);
    return Math.abs(normalizedAngle) > this.MAX_TILT_ANGLE;
  }

  private normalizeAngle(angle: number): number {
    while (angle > Math.PI) angle -= 2 * Math.PI;
    while (angle < -Math.PI) angle += 2 * Math.PI;
    return angle;
  }

  private shouldGameOver(): boolean {
    if (this.state.blocks.length === 0) return false;

    const platformCenterX = this.CANVAS_WIDTH / 2;
    let totalAngle = 0;
    let overTiltedCount = 0;
    let maxOffset = 0;

    for (const block of this.state.blocks) {
      const normalizedAngle = this.normalizeAngle(block.angle);
      totalAngle += normalizedAngle;

      if (Math.abs(normalizedAngle) > this.MAX_TILT_ANGLE) {
        overTiltedCount++;
      }

      const offset = Math.abs(block.position.x - platformCenterX);
      if (offset > maxOffset) {
        maxOffset = offset;
      }
    }

    const avgAngle = totalAngle / this.state.blocks.length;

    const allBlocksOverTilted = overTiltedCount === this.state.blocks.length;
    const avgAngleExceedsLimit = Math.abs(avgAngle) > this.MAX_TILT_ANGLE * 0.7;
    const blocksTooFar = maxOffset > this.MAX_OFFSET_FROM_CENTER;

    return allBlocksOverTilted || (avgAngleExceedsLimit && blocksTooFar);
  }

  private areBlocksStable(): boolean {
    for (const block of this.state.blocks) {
      const linearSpeed = Math.sqrt(
        block.velocity.x * block.velocity.x + 
        block.velocity.y * block.velocity.y
      );

      if (linearSpeed > this.SLEEP_VELOCITY_THRESHOLD ||
          Math.abs(block.angularVelocity) > this.SLEEP_ANGULAR_VELOCITY_THRESHOLD) {
        return false;
      }
    }
    return true;
  }

  private stabilizationComplete(): void {
    this.state.isStabilizing = false;
    this.state.stabilizationStartTime = null;
    this.state.combo++;

    const baseScore = 10;
    const heightBonus = Math.floor(this.calculateStackHeight() / 20);
    let totalScore = baseScore + heightBonus;

    if (this.state.combo >= 5) {
      const comboBonus = Math.floor(this.state.combo * 2);
      totalScore += comboBonus;
      this.showSuccessPopup(`+${totalScore} 分! 连击 x${this.state.combo}`);
    } else {
      this.showSuccessPopup(`+${totalScore} 分!`);
    }

    this.state.score += totalScore;
    this.state.stackHeight = this.calculateStackHeight();

    if (this.state.score > this.state.highScore) {
      this.state.highScore = this.state.score;
    }

    this.updateUI();
  }

  private calculateStackHeight(): number {
    if (this.state.blocks.length === 0) return 0;

    let minY = Infinity;
    for (const block of this.state.blocks) {
      const blockTop = block.position.y - this.BLOCK_HEIGHT / 2;
      if (blockTop < minY) {
        minY = blockTop;
      }
    }

    const platformTop = this.PLATFORM_Y - this.PLATFORM_HEIGHT / 2;
    return Math.max(0, platformTop - minY);
  }

  private showSuccessPopup(message: string): void {
    const popup = document.getElementById('success-popup');
    if (popup) {
      popup.textContent = message;
      popup.classList.add('show');

      setTimeout(() => {
        popup.classList.remove('show');
      }, 1500);
    }
  }

  private gameOver(): void {
    if (this.state.isGameOver) return;

    this.state.isGameOver = true;
    this.state.isStabilizing = false;
    this.saveHighScore();

    const overlay = document.getElementById('game-over-overlay');
    const finalScore = document.getElementById('final-score');
    const finalHighScore = document.getElementById('final-high-score');

    if (overlay && finalScore && finalHighScore) {
      finalScore.textContent = this.state.score.toString();
      finalHighScore.textContent = this.state.highScore.toString();
      overlay.classList.add('show');
    }
  }

  private resetGame(): void {
    for (const block of this.state.blocks) {
      Composite.remove(this.world, block);
    }

    this.state = {
      score: 0,
      highScore: this.state.highScore,
      stackHeight: 0,
      combo: 0,
      isGameOver: false,
      isStabilizing: false,
      currentTheme: this.state.currentTheme,
      blocks: [],
      platform: this.state.platform,
      stabilizationStartTime: null,
      lastBlockHeight: 0,
      lastBlockPlaceTime: null
    };

    const overlay = document.getElementById('game-over-overlay');
    if (overlay) {
      overlay.classList.remove('show');
    }

    this.updateUI();
  }

  private switchTheme(): void {
    this.state.currentTheme = this.state.currentTheme === 'wood' ? 'metal' : 'wood';
    const theme = themes[this.state.currentTheme];

    this.render.options.background = theme.background;

    if (this.state.platform) {
      this.state.platform.render.fillStyle = theme.platformFill;
      this.state.platform.render.strokeStyle = theme.platformStroke;
    }

    for (const block of this.state.blocks) {
      block.render.fillStyle = theme.blockFill;
      block.render.strokeStyle = theme.blockStroke;
    }

    const themeBtn = document.getElementById('btn-theme');
    if (themeBtn) {
      themeBtn.textContent = `当前主题: ${theme.name}`;
    }
  }

  private updateUI(): void {
    const currentScoreEl = document.getElementById('current-score');
    const highScoreEl = document.getElementById('high-score');
    const stackHeightEl = document.getElementById('stack-height');
    const comboEl = document.getElementById('combo');

    if (currentScoreEl) currentScoreEl.textContent = this.state.score.toString();
    if (highScoreEl) highScoreEl.textContent = this.state.highScore.toString();
    if (stackHeightEl) stackHeightEl.textContent = this.state.stackHeight.toString();
    if (comboEl) comboEl.textContent = this.state.combo.toString();
  }

  private setupEventListeners(): void {
    this.canvas.addEventListener('click', (e: MouseEvent) => {
      const rect = this.canvas.getBoundingClientRect();
      const scaleX = this.CANVAS_WIDTH / rect.width;
      const x = (e.clientX - rect.left) * scaleX;
      this.createBlock(x);
    });

    const resetBtn = document.getElementById('btn-reset');
    if (resetBtn) {
      resetBtn.addEventListener('click', () => this.resetGame());
    }

    const playAgainBtn = document.getElementById('btn-play-again');
    if (playAgainBtn) {
      playAgainBtn.addEventListener('click', () => this.resetGame());
    }

    const themeBtn = document.getElementById('btn-theme');
    if (themeBtn) {
      themeBtn.textContent = `当前主题: ${themes[this.state.currentTheme].name}`;
      themeBtn.addEventListener('click', () => this.switchTheme());
    }
  }
}

document.addEventListener('DOMContentLoaded', () => {
  new BalanceStackGame();
});
