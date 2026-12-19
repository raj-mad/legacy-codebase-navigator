package com.acme.retail.common;

@MappedSuperclass
public abstract class BaseEntity {
    protected Long id;
    protected java.util.Date createdAt;
}
