"""
SentinelGuard — Synthetic Mouse Telemetry Dataset Generator

Generates realistic, overlapping kinematic distributions for:
  Class 0: Human-like behavior (natural acceleration, corrective curvature, physiological tremor)
  Class 1: Bot-like behavior (linear interpolation, unnaturally rigid paths, or synthetic jitter)

Designed to be statistically non-trivial with realistic overlapping distributions and noise.
Deterministic via fixed random_state.
"""

import os
from pathlib import Path
from typing import Tuple
import numpy as np
import pandas as pd
from .features import FEATURE_NAMES


def generate_synthetic_data(
    n_samples: int = 1200,
    random_state: int = 42
) -> pd.DataFrame:
    """
    Generates a balanced, realistic synthetic dataset of mouse telemetry features.
    
    Args:
        n_samples: Total number of samples (split 50/50 between human and bot).
        random_state: Random seed for deterministic generation.
        
    Returns:
        pd.DataFrame with 10 feature columns plus 'label' (0 = human, 1 = bot).
    """
    rng = np.random.RandomState(random_state)
    n_class = n_samples // 2

    # ========================================================
    # 1. Human Telemetry Generation (Class 0)
    # Modeled after real human motor control kinematics (Fitts' Law, bell-shaped velocity profiles,
    # and targeted ballistic reaches sampled at 50ms intervals / 500ms flushes).
    # ========================================================
    # Movement point counts sampled per batch (content.js flushes on 500ms idle or batch size 25)
    human_movement_count = rng.choice(
        [rng.randint(3, 8), rng.randint(8, 20), rng.randint(20, 38)],
        p=[0.25, 0.50, 0.25],
        size=n_class
    )
    # Duration: 80ms to 2400ms
    human_duration = rng.lognormal(mean=6.3, sigma=0.6, size=n_class).clip(80.0, 2600.0)
    # Average velocity: 0.08 to 3.5 px/ms
    human_avg_vel = rng.lognormal(mean=-0.3, sigma=0.7, size=n_class).clip(0.08, 3.5)
    human_distance = human_avg_vel * human_duration

    # Human bell-curve velocity profile: peak velocity is 1.4x to 3.2x average velocity
    vel_ratio = rng.uniform(1.4, 3.0, size=n_class)
    human_max_vel = human_avg_vel * vel_ratio

    # Velocity variance scales naturally with velocity range (Vmax - Vavg)
    vel_spread = human_max_vel - human_avg_vel
    human_vel_var = (vel_spread ** 1.8) * rng.uniform(0.12, 0.45, size=n_class) + rng.exponential(0.01, size=n_class)
    human_vel_var = human_vel_var.clip(0.001, 8.5)

    # Direction changes: short ballistic reaches to buttons frequently have 0 direction changes;
    # longer exploratory strokes have 1-6 corrective adjustments
    dir_change_prob_zero = np.where(human_movement_count < 10, 0.55, 0.15)
    has_zero_dc = rng.rand(n_class) < dir_change_prob_zero
    human_dir_changes = rng.poisson(lam=np.maximum(1.0, human_movement_count * 0.12), size=n_class).clip(1, 8)
    human_dir_changes[has_zero_dc] = 0

    # Average direction change: 0 if dc=0; otherwise smooth angular deflection (0.05 to 0.45 rad)
    human_avg_dir_change = np.zeros(n_class)
    active_dc = human_dir_changes > 0
    human_avg_dir_change[active_dc] = rng.uniform(0.05, 0.45, size=np.sum(active_dc))
    # Occasional sharp turn when rebounding or changing intent
    sharp_turn_mask = active_dc & (rng.rand(n_class) < 0.10)
    human_avg_dir_change[sharp_turn_mask] = rng.uniform(0.45, 1.2, size=np.sum(sharp_turn_mask))

    # Path efficiency: 75% direct button reaches (0.88 - 0.998), 25% curved wanders (0.45 - 0.88)
    is_direct_reach = rng.rand(n_class) < 0.75
    human_path_eff = np.empty(n_class)
    human_path_eff[is_direct_reach] = rng.uniform(0.88, 0.998, size=np.sum(is_direct_reach))
    human_path_eff[~is_direct_reach] = rng.uniform(0.45, 0.88, size=np.sum(~is_direct_reach))
    human_straightness = (human_path_eff * rng.uniform(0.95, 1.02, size=n_class)).clip(0.40, 1.0)

    human_df = pd.DataFrame({
        "movement_count": human_movement_count,
        "total_distance": np.round(human_distance, 2),
        "movement_duration": np.round(human_duration, 1),
        "average_velocity": np.round(human_avg_vel, 4),
        "maximum_velocity": np.round(human_max_vel, 4),
        "velocity_variance": np.round(human_vel_var, 4),
        "direction_change_count": human_dir_changes,
        "average_direction_change": np.round(human_avg_dir_change, 4),
        "path_efficiency": np.round(human_path_eff, 4),
        "straightness_ratio": np.round(human_straightness, 4),
        "label": 0
    })

    # ========================================================
    # 2. Bot Telemetry Generation (Class 1)
    # Distinct non-human automated patterns:
    #   - 2A: Linear scripts (45%): constant speed, pe > 0.995, vel_var ~ 0, max_vel == avg_vel
    #   - 2B: Synthetic jitter / random walk (35%): high direction changes, pe < 0.55, avg_dc > 0.7 rad
    #   - 2C: Borderline / evasion scripts (20%): mechanical velocity with slight curvature (OTP tier)
    # ========================================================
    n_linear = int(n_class * 0.45)
    n_jitter = int(n_class * 0.35)
    n_border = n_class - n_linear - n_jitter

    # 2A: Linear Scripts
    linear_movement_count = rng.randint(4, 30, size=n_linear)
    linear_duration = rng.uniform(80.0, 800.0, size=n_linear)
    linear_avg_vel = rng.uniform(0.5, 4.0, size=n_linear)
    linear_distance = linear_avg_vel * linear_duration
    # Hallmark: max velocity almost identical to average velocity (no acceleration profile)
    linear_max_vel = linear_avg_vel * rng.uniform(1.000, 1.040, size=n_linear)
    # Hallmark: near-zero velocity variance
    linear_vel_var = rng.uniform(0.000001, 0.0008, size=n_linear)
    # Hallmark: perfectly straight (0 direction changes or 1 right-angle corner)
    linear_dir_changes = rng.choice([0, 1], p=[0.90, 0.10], size=n_linear)
    linear_avg_dir_change = np.where(linear_dir_changes == 0, 0.0, rng.uniform(1.2, 1.57, size=n_linear))
    linear_path_eff = rng.uniform(0.995, 1.000, size=n_linear)
    linear_straightness = rng.uniform(0.995, 1.000, size=n_linear)

    # 2B: Jitter / Synthetic Random-Walk Bots
    jitter_movement_count = rng.randint(15, 45, size=n_jitter)
    jitter_duration = rng.uniform(300.0, 1500.0, size=n_jitter)
    jitter_distance = rng.uniform(100.0, 800.0, size=n_jitter)
    jitter_avg_vel = jitter_distance / jitter_duration
    jitter_max_vel = jitter_avg_vel * rng.uniform(2.8, 6.0, size=n_jitter)
    # Hallmark: unnaturally high erratic variance without smooth curve
    jitter_vel_var = rng.uniform(1.5, 9.0, size=n_jitter)
    # Hallmark: excessive direction changes (rapid jagged oscillations)
    jitter_dir_changes = rng.randint(8, 25, size=n_jitter)
    jitter_avg_dir_change = rng.uniform(0.70, 2.20, size=n_jitter)
    jitter_path_eff = rng.uniform(0.15, 0.55, size=n_jitter)
    jitter_straightness = rng.uniform(0.18, 0.58, size=n_jitter)

    # 2C: Borderline / Evasion Bots (Targeting OTP 0.30 - 0.70 tier)
    border_movement_count = rng.randint(6, 25, size=n_border)
    border_duration = rng.uniform(200.0, 900.0, size=n_border)
    border_avg_vel = rng.uniform(0.3, 2.0, size=n_border)
    border_distance = border_avg_vel * border_duration
    border_max_vel = border_avg_vel * rng.uniform(1.10, 1.35, size=n_border)
    border_vel_var = rng.uniform(0.001, 0.010, size=n_border)
    border_dir_changes = rng.choice([1, 2], size=n_border)
    border_avg_dir_change = rng.uniform(0.10, 0.25, size=n_border)
    border_path_eff = rng.uniform(0.93, 0.98, size=n_border)
    border_straightness = rng.uniform(0.94, 0.99, size=n_border)

    bot_df = pd.DataFrame({
        "movement_count": np.concatenate([linear_movement_count, jitter_movement_count, border_movement_count]),
        "total_distance": np.round(np.concatenate([linear_distance, jitter_distance, border_distance]), 2),
        "movement_duration": np.round(np.concatenate([linear_duration, jitter_duration, border_duration]), 1),
        "average_velocity": np.round(np.concatenate([linear_avg_vel, jitter_avg_vel, border_avg_vel]), 4),
        "maximum_velocity": np.round(np.concatenate([linear_max_vel, jitter_max_vel, border_max_vel]), 4),
        "velocity_variance": np.round(np.concatenate([linear_vel_var, jitter_vel_var, border_vel_var]), 4),
        "direction_change_count": np.concatenate([linear_dir_changes, jitter_dir_changes, border_dir_changes]),
        "average_direction_change": np.round(np.concatenate([linear_avg_dir_change, jitter_avg_dir_change, border_avg_dir_change]), 4),
        "path_efficiency": np.round(np.concatenate([linear_path_eff, jitter_path_eff, border_path_eff]), 4),
        "straightness_ratio": np.round(np.concatenate([linear_straightness, jitter_straightness, border_straightness]), 4),
        "label": 1
    })

    # Combine and shuffle
    df = pd.concat([human_df, bot_df], ignore_index=True)
    df = df.sample(frac=1.0, random_state=random_state).reset_index(drop=True)

    # Ensure all feature columns match FEATURE_NAMES order
    cols = FEATURE_NAMES + ["label"]
    return df[cols]


def save_synthetic_dataset(output_path: Path, n_samples: int = 1200, random_state: int = 42) -> Path:
    """Generates and writes synthetic telemetry dataset to CSV."""
    output_path = Path(output_path)
    output_path.parent.mkdir(parents=True, exist_ok=True)
    df = generate_synthetic_data(n_samples=n_samples, random_state=random_state)
    df.to_csv(output_path, index=False)
    return output_path
