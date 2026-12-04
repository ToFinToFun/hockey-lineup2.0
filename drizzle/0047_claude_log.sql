CREATE TABLE `claude_log` (
	`id` int AUTO_INCREMENT NOT NULL,
	`method` varchar(10) NOT NULL,
	`path` varchar(255) NOT NULL,
	`body` text,
	`status` int NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `claude_log_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE INDEX `claude_log_created` ON `claude_log` (`createdAt`);