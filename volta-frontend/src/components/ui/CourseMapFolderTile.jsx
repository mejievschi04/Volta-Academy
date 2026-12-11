import React from 'react';
import Folder from './Folder';
import { toImageUrl } from '../../utils/imageUrl';
import { useCoverImage } from '../../hooks/useCoverImage';
import './CourseMapFolderTile.css';
import { courseProgressLabel } from '../../utils/courseProgressLabel.js';
import { useT } from '../../contexts/LanguageContextShared.js';

const CourseMapFolderTile = ({
	title,
	subtitle,
	count,
	color = '#e6d800',
	imageUrl = null,
	coverFocus = null,
	progress = null,
	ctaLabel = 'Deschide mapa',
	onOpen,
	topLeftSlot = null,
	topRightSlot = null,
	className = '',
	style,
}) => {
	const t = useT();
	const normalizedProgress = Number.isFinite(Number(progress))
		? Math.min(100, Math.max(0, Number(progress)))
		: null;
	const courseCount = Number.isFinite(Number(count)) ? Number(count) : 0;
	const cover = useCoverImage(imageUrl ? toImageUrl(imageUrl) || imageUrl : null);
	const folderImage = cover.failed ? null : cover.src;
	const classes = ['course-map-folder-tile', className].filter(Boolean).join(' ');
	const tileStyle = { '--color-primary': color, ...style };
	const itemNodes = [
		normalizedProgress !== null ? (
			<span className="course-map-folder-tile__paper-value">{courseProgressLabel(normalizedProgress)}</span>
		) : null,
		<span className="course-map-folder-tile__paper-label">{t('Mapa')}</span>,
	];

	const handleKeyDown = (event) => {
		// doar când mapa are focusul: tastele de pe butoanele din card (ex. mutare) nu o deschid
		if (event.target !== event.currentTarget) return;
		if (event.key === 'Enter' || event.key === ' ') {
			event.preventDefault();
			onOpen?.();
		}
	};

	return (
		<div className={classes} style={tileStyle}>
			<div
				className="course-map-folder-tile__hit"
				role="button"
				tabIndex={0}
				onClick={onOpen}
				onKeyDown={handleKeyDown}
				aria-label={t(ctaLabel)}
			>
				<div className="course-map-folder-tile__stage">
					{topLeftSlot ? <span className="course-map-folder-tile__tl">{topLeftSlot}</span> : null}
					{topRightSlot ? <span className="course-map-folder-tile__tr">{topRightSlot}</span> : null}
					<span className="course-map-folder-tile__count" hidden aria-hidden>
						{courseCount === 1 ? t('{count} curs', { count: courseCount }) : t('{count} cursuri', { count: courseCount })}
					</span>
					<div className="course-map-folder-tile__visual" aria-hidden>
						<Folder size={2.72} color={color} items={itemNodes} frontImage={folderImage} onFrontImageError={cover.onError} coverFocus={coverFocus} interactive={false} />
					</div>
				</div>

				<div className="course-map-folder-tile__meta">
					<h3 className="course-map-folder-tile__title">{title || t('Mapa')}</h3>
					{subtitle ? <p className="course-map-folder-tile__subtitle">{subtitle}</p> : null}
					<div
						className={`course-map-folder-tile__progress${normalizedProgress === null ? ' course-map-folder-tile__progress--empty' : ''}${normalizedProgress === 0 ? ' course-map-folder-tile__progress--zero' : ''}`}
						aria-hidden
					>
						<span style={{ width: normalizedProgress !== null ? `${normalizedProgress}%` : '0%' }} />
					</div>
					<div className="course-map-folder-tile__footer" aria-hidden>
						<span>{t(ctaLabel)}</span>
						<span>-&gt;</span>
					</div>
				</div>
			</div>
		</div>
	);
};

export default CourseMapFolderTile;
