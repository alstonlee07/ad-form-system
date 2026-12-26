-- 資料表結構 (不含資料)
SET NAMES utf8mb4;

CREATE TABLE `audit_logs` (
  `id` int NOT NULL AUTO_INCREMENT,
  `action_type` varchar(50) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `salesCode` varchar(50) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `name` varchar(100) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `operator` varchar(50) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `details` text COLLATE utf8mb4_unicode_ci,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `request_create` (
  `id` int NOT NULL AUTO_INCREMENT,
  `salesCode` varchar(50) COLLATE utf8mb4_unicode_ci NOT NULL,
  `name` varchar(100) COLLATE utf8mb4_unicode_ci NOT NULL,
  `company` varchar(50) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `system_role` varchar(20) COLLATE utf8mb4_unicode_ci DEFAULT 'USER',
  `mailbox` varchar(10) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `orgCategory` varchar(100) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `division` varchar(100) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `department` varchar(100) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `section` varchar(100) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `levelCond` varchar(50) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `ouPath` text COLLATE utf8mb4_unicode_ci,
  `supervisorCode` varchar(50) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `supervisorName` varchar(100) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `effectiveDate` date DEFAULT NULL COMMENT '預計啟用日期',
  `submitter` varchar(50) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `submitterCode` varchar(50) COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '提交者帳號',
  `status` varchar(50) COLLATE utf8mb4_unicode_ci DEFAULT 'Pending',
  `reject_reason` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `userDN` varchar(512) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `errorMsg` text COLLATE utf8mb4_unicode_ci,
  `createdAt` datetime DEFAULT CURRENT_TIMESTAMP,
  `updatedAt` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `completedAt` datetime DEFAULT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `request_permission` (
  `id` int NOT NULL AUTO_INCREMENT,
  `salesCode` varchar(50) COLLATE utf8mb4_unicode_ci NOT NULL,
  `name` varchar(100) COLLATE utf8mb4_unicode_ci NOT NULL,
  `network_perms` json DEFAULT NULL,
  `email_perms` json DEFAULT NULL,
  `folder_perms` json DEFAULT NULL,
  `other_software` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `public_mailbox_reason` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `folder_reason` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `supervisor_code` varchar(50) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `manager_status` varchar(50) COLLATE utf8mb4_unicode_ci DEFAULT 'Pending',
  `manager_comment` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `submitter` varchar(50) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `status` varchar(50) COLLATE utf8mb4_unicode_ci DEFAULT 'Pending_Manager',
  `createdAt` datetime DEFAULT CURRENT_TIMESTAMP,
  `updatedAt` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `request_resign` (
  `id` int NOT NULL AUTO_INCREMENT,
  `salesCode` varchar(50) COLLATE utf8mb4_unicode_ci NOT NULL,
  `name` varchar(100) COLLATE utf8mb4_unicode_ci NOT NULL,
  `resignDate` date NOT NULL,
  `resignReason` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `company` varchar(50) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `department` varchar(100) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `section` varchar(100) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `ouPath` text COLLATE utf8mb4_unicode_ci,
  `userDN` varchar(512) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `submitter` varchar(50) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `submitterCode` varchar(50) COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '提交者帳號',
  `status` varchar(50) COLLATE utf8mb4_unicode_ci DEFAULT 'Pending',
  `reject_reason` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `createdAt` datetime DEFAULT CURRENT_TIMESTAMP,
  `updatedAt` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `completedAt` datetime DEFAULT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `web_users` (
  `id` int NOT NULL AUTO_INCREMENT,
  `username` varchar(50) COLLATE utf8mb4_unicode_ci NOT NULL,
  `password` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `display_name` varchar(50) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `role` varchar(20) COLLATE utf8mb4_unicode_ci DEFAULT 'USER',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `username` (`username`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
