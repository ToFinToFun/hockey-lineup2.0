CREATE TABLE `training_lineups` (
	`id` int AUTO_INCREMENT NOT NULL,
	`eventDate` varchar(10) NOT NULL,
	`eventTime` varchar(5) NOT NULL,
	`endTime` varchar(5),
	`location` varchar(120),
	`lineup` json NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `training_lineups_id` PRIMARY KEY(`id`),
	CONSTRAINT `training_lineups_event` UNIQUE(`eventDate`,`eventTime`)
);
