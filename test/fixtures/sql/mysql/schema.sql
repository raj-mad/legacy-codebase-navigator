CREATE TABLE `owners` (
  `id` int NOT NULL AUTO_INCREMENT,
  `last_name` varchar(30) CHARACTER SET utf8 DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_last_name` (`last_name`)
) ENGINE=InnoDB;

CREATE TABLE `pets` (
  `id` int NOT NULL AUTO_INCREMENT,
  `owner_id` int NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `ux_owner` (`owner_id`),
  CONSTRAINT `fk_pets_owner` FOREIGN KEY (`owner_id`) REFERENCES `owners` (`id`)
) ENGINE=InnoDB;

DELIMITER $$
CREATE PROCEDURE rename_owner(IN p_id INT, IN p_name VARCHAR(30))
BEGIN
  DECLARE n INT;
  SELECT COUNT(*) INTO n FROM pets WHERE owner_id = p_id;
  IF n = 0 THEN
    UPDATE owners SET last_name = p_name WHERE id = p_id;
  END IF;
  INSERT INTO owner_history (owner_id, last_name) VALUES (p_id, p_name)
    ON DUPLICATE KEY UPDATE last_name = p_name;
END$$
DELIMITER ;

CREATE TRIGGER trg_owner_delete BEFORE DELETE ON owners FOR EACH ROW
BEGIN
  DELETE FROM pets WHERE owner_id = OLD.id;
END;
