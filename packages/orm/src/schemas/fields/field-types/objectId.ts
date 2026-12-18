import { BaseField } from "../../types";
import { toObjectId } from "../../../utils";

export interface ObjectIdFieldProps extends BaseField {
    default?: string;
    ref?: string; // The name of the model to reference
}

export interface ObjectIdField extends ObjectIdFieldProps {
    type: "objectId";
}

export const createObjectIdField = <const T extends ObjectIdFieldProps>(props: T) => {
    return {
        ...props,
        type: 'objectId' as const,
        transform: toObjectId,
    }
}