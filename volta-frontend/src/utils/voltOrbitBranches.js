function fanFrom(parent, count, distance, center, spread) {
	return Array.from({ length: count }, (_, index) => {
		const t = count === 1 ? 0.5 : index / (count - 1);
		const angle = center + spread * (t - 0.5);
		return {
			x: parent.x + Math.cos(angle) * distance,
			y: parent.y - Math.sin(angle) * distance,
		};
	});
}

function inside(point, bounds, obstacles) {
	if (point.x < bounds.minX || point.x > bounds.maxX || point.y < bounds.minY || point.y > bounds.maxY) return false;
	return obstacles.every((obstacle) => Math.hypot(point.x - obstacle.x, point.y - obstacle.y) >= obstacle.clearance);
}

function separated(points, gap) {
	for (let i = 0; i < points.length; i += 1) {
		for (let j = i + 1; j < points.length; j += 1) {
			if (Math.hypot(points[i].x - points[j].x, points[i].y - points[j].y) < gap) return false;
		}
	}
	return true;
}

export function placeOrbitBranches(parent, count, distance, bounds, obstacles = [], separation = 124) {
	if (!parent || count < 1) return [];
	const parentAngle = Math.atan2(-parent.y, parent.x);
	const centers = [parentAngle, parentAngle + Math.PI / 2, parentAngle - Math.PI / 2, parentAngle + 2, parentAngle - 2];
	const spreads = [1.7, 2.05, 1.4];
	for (const reach of [distance, distance * 0.9, distance * 1.08]) {
		for (const center of centers) {
			for (const spread of spreads) {
				const points = fanFrom(parent, count, reach, center, spread);
				if (points.every((point) => inside(point, bounds, obstacles)) && separated(points, separation)) return points;
			}
		}
	}
	const fallback = fanFrom(parent, count, distance * 0.74, parentAngle, 0.9);
	return fallback.map((point) => ({
		x: Math.min(bounds.maxX, Math.max(bounds.minX, point.x)),
		y: Math.min(bounds.maxY, Math.max(bounds.minY, point.y)),
	}));
}
