import { BaseField } from "../../types";


export interface BooleanFieldProps extends BaseField {
    default?: boolean;
}

export interface BooleanField extends BooleanFieldProps {
    type: 'boolean';
}

export const createBooleanField = <const T extends BooleanFieldProps>(props: T) => {
    return {
        ...props,
        type: 'boolean' as const,
    }
}