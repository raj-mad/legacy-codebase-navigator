package org.example.app.vet;

import org.example.app.model.BaseEntity;

@Entity
@Table(name = "vets")
public class Vet extends BaseEntity {
    private String name;
}
