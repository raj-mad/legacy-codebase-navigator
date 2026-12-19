package org.example.app.owner;

import org.example.app.model.BaseEntity;

@Entity
@Table(name = "visits")
public class Visit extends BaseEntity {
    private String description;
    private PetType petType;
}
