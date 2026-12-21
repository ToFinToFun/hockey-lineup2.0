CREATE TABLE `match_predictions` (
	`matchId` int NOT NULL,
	`whiteWin` double NOT NULL,
	`coverage` double NOT NULL,
	`backfilled` boolean NOT NULL DEFAULT false,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `match_predictions_matchId` PRIMARY KEY(`matchId`)
);
